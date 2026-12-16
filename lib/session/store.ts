import { GnusClient, createGnusClient } from "../gnus/client";
import { GnusError, normalizeError } from "../gnus/errors";
import { createInjectedTransport } from "../gnus/transport/injected";
import { DetectEnv, detectTransport } from "../gnus/transport/select";
import type { Transport } from "../gnus/transport/types";
import type {
  SignClientLike,
  WalletConnectLoader,
  WalletConnectModule,
  WcSession,
} from "../gnus/transport/walletconnect";
import { INITIAL_STATE, SessionEvent, SessionState, reduce } from "./machine";

export interface SessionEnv extends DetectEnv {
  /** False while the tab is hidden. Left out, the tab counts as visible. */
  isVisible?(): boolean;
  /** Loads the WalletConnect code on the browser path. Left out, the browser path ends at "GeniusWallet required". */
  loadWalletConnect?: WalletConnectLoader;
}

/** A tracked read unanswered for this long shows "GeniusWallet isn't responding"; the read is not abandoned. */
export const NO_REPLY_MS = 15000;

/** The text the wallet gave for declining a pairing is shown cut to this many characters. */
const MAX_DETAIL = 200;
const PROPOSAL_EXPIRED = "Proposal expired";
const PING_MS = 10000;
/** A wallet that revoked the site answers pings but drops reads, so only a read notices it going. */
const LIVENESS_MS = 30000;
const END_REASON = { code: 6000, message: "User disconnected." };

/** Seconds between getAccounts retries while the wallet is starting up; the last step repeats. */
export const STARTUP_RETRY_SECONDS = [1, 2, 4, 8, 16, 30];

export interface SessionStore {
  getState(): SessionState;
  subscribe(listener: () => void): () => void;
  /** Idempotent: detection and the connect call run once per store. */
  start(): void;
  /** Re-runs the connect call from a failure screen; after a restore that got no answer, pings the stored session again. */
  retry(): void;
  /** WalletConnect only: ends the session and moves to the disconnected screen. */
  disconnect(): void;
  /** The Connect again button: one more connect call, which prompts in the wallet. */
  connectAgain(): void;
  /** Retries getAccounts now and restarts the startup schedule. */
  tryNow(): void;
  /** The live client, or null before the injected wallet is attached. */
  getClient(): GnusClient | null;
  /** Wraps a wallet request so the session can notice when the wallet stops answering; `hint: false` (the submit) only marks the wallet busy, without the 15 s hint. */
  track<T>(read: Promise<T>, options?: { hint?: boolean }): Promise<T>;
  /** An account query's error: the session moves only for the codes that concern it. */
  report(error: GnusError): void;
  dispose(): void;
}

export function createSessionStore(env: SessionEnv): SessionStore {
  let state = INITIAL_STATE;
  let started = false;
  let disposed = false;
  let client: GnusClient | null = null;
  let walletConnect: SignClientLike | null = null;
  let wcModule: WalletConnectModule | null = null;
  let wcSession: WcSession | null = null;
  // A stored session found on start that has not answered a ping yet.
  let pendingSession: WcSession | null = null;
  // Counts pairings, so an answer to a code that was replaced is ignored.
  let pairingRun = 0;
  // A proposal expired while the tab was hidden; the next visit asks for a fresh code.
  let pairingStale = false;
  let retryTimer: unknown = null;
  let livenessTimer: unknown = null;
  let retryStep = 0;
  let readInFlight = false;
  // Wallet requests the page is still owed an answer to: reads, account queries and the submit.
  let trackedRequests = 0;
  // The connect read belongs to a session restored from storage, whose first failure can mean the wallet revoked it.
  let restoreRead = false;
  let slowReads = 0;
  // Counts identity events, so a read that began before one cannot put the older identity back.
  let identityEvents = 0;
  const cleanups: Array<() => void> = [];
  const listeners = new Set<() => void>();

  function stopRetryTimer(): void {
    if (retryTimer !== null) {
      env.clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  // One timer while the wallet is starting up; leaving that phase cancels it.
  function syncRetryTimer(): void {
    if (state.phase !== "startingUp") {
      stopRetryTimer();
      retryStep = 0;
      return;
    }
    if (retryTimer !== null || readInFlight || disposed) {
      return;
    }
    const seconds = STARTUP_RETRY_SECONDS[Math.min(retryStep, STARTUP_RETRY_SECONDS.length - 1)];
    retryStep += 1;
    retryTimer = env.setTimeout(() => {
      retryTimer = null;
      readAccounts();
    }, seconds * 1000);
  }

  function dispatch(event: SessionEvent): void {
    const next = reduce(state, event);
    if (next !== state) {
      state = next;
      for (const listener of [...listeners]) {
        listener();
      }
    }
    syncRetryTimer();
  }

  // The wallet owes the page an answer of its own: it is busy serving the page, not gone.
  const requestInFlight = (): boolean => readInFlight || trackedRequests > 0;

  function track<T>(read: Promise<T>, options: { hint?: boolean } = {}): Promise<T> {
    trackedRequests += 1;
    let slow = false;
    // The submit's wait is expected to run past a minute, so it marks the wallet busy without the hint.
    const timer =
      options.hint === false
        ? null
        : env.setTimeout(() => {
            slow = true;
            slowReads += 1;
            dispatch({ type: "noReply" });
          }, NO_REPLY_MS);
    const settled = (): void => {
      trackedRequests -= 1;
      if (timer !== null) {
        env.clearTimeout(timer);
      }
      if (slow) {
        slowReads -= 1;
        if (slowReads === 0 && !disposed) {
          dispatch({ type: "replyArrived" });
        }
      }
      // The last owed answer ended the busy stretch: the next probe comes 30 s later, as after any probe.
      if (trackedRequests === 0 && !readInFlight) {
        stopLiveness();
        scheduleLiveness();
      }
    };
    read.then(settled, settled);
    return read;
  }

  // The connect call has no timeout: the wallet may hold it until the user answers its prompt.
  // A re-read of a connected session is tracked like any other read.
  function readAccounts(source: "connect" | "identity" = "connect"): void {
    if (!client || readInFlight) {
      return;
    }
    readInFlight = true;
    const restoring = restoreRead;
    const seen = identityEvents;
    const read = client.getAccounts();
    (source === "identity" ? track(read) : read).then(
      (accounts) => {
        readInFlight = false;
        restoreRead = false;
        if (!disposed && (seen === identityEvents || state.accounts === null)) {
          dispatch({ type: "accountsReceived", accounts });
        }
      },
      (err: unknown) => {
        readInFlight = false;
        restoreRead = false;
        if (!disposed) {
          const error = normalizeError(err);
          // A restored session that stays silent while the network is up was revoked on the wallet side:
          // the wallet answers its pings but drops every request. End it and bring a fresh code.
          if (restoring && source === "connect" && error.kind === "walletOffline" && walletConnect?.isOnline() === true) {
            dropSessionAndPair();
            return;
          }
          dispatch(source === "connect" ? { type: "connectFailed", error } : { type: "errorReported", error, source });
        }
      },
    );
  }

  function onVisible(): void {
    if (env.isVisible?.() === false) {
      stopLiveness();
      return;
    }
    if (wcSession) {
      void checkLiveness();
    }
    if (pairingStale) {
      pair();
    } else if (state.phase === "ready" || state.phase === "switching") {
      readAccounts("identity");
    }
  }

  function connect(first: SessionEvent): void {
    if (!client) {
      return;
    }
    stopRetryTimer();
    dispatch(first);
    readAccounts();
  }

  function attach(transport: Transport, kind: "injected" | "walletconnect"): void {
    dispatch({ type: "transportChosen", transport: kind });
    const live = createGnusClient(transport);
    client = live;
    cleanups.push(() => live.close());
    cleanups.push(
      live.on(
        "gnus_accountsChanged",
        (accounts) => {
          identityEvents += 1;
          dispatch({ type: "accountsReceived", accounts });
        },
        (error) => dispatch({ type: "errorReported", error, source: "identity" }),
      ),
    );
    const ended = (): void => {
      if (kind === "walletconnect") {
        wcSession = null;
        stopLiveness();
      }
      dispatch({ type: kind === "walletconnect" ? "sessionEnded" : "disconnected" });
    };
    cleanups.push(live.on("disconnect", ended, ended));
    cleanups.push(
      live.on(
        "gnus_networkChanged",
        (network) => {
          identityEvents += 1;
          dispatch({ type: "networkChanged", network });
        },
        (error) => dispatch({ type: "errorReported", error, source: "identity" }),
      ),
    );
    connect({ type: "connectStarted" });
  }

  function closeWalletConnect(): void {
    stopLiveness();
    const closing = walletConnect;
    walletConnect = null;
    wcSession = null;
    pendingSession = null;
    pairingRun += 1;
    closing?.close().catch(() => {});
  }

  function attachSession(session: WcSession, firstReadOpensPrompt: boolean): void {
    if (!walletConnect || !wcModule) {
      return;
    }
    wcSession = session;
    attach(wcModule.createWalletConnectTransport(walletConnect, session, { firstReadOpensPrompt }), "walletconnect");
    scheduleLiveness();
  }

  // The wallet's decision stands, but a session that is not GeniusWallet, or too old, is ended here so the next connect pairs fresh.
  function onApproved(session: WcSession): void {
    const verdict = wcModule?.classifyNamespaces(session) ?? "notGenius";
    if (verdict === "ok") {
      attachSession(session, true);
      return;
    }
    walletConnect?.disconnect({ topic: session.topic, reason: END_REASON }).catch(() => {});
    dispatch({ type: "pairingRefused", cause: verdict === "notGenius" ? "notGenius" : "walletOld" });
  }

  function onPairingFailed(err: unknown): void {
    const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
    if (code === 0 || message === PROPOSAL_EXPIRED) {
      if (env.isVisible?.() === false) {
        pairingStale = true;
      } else {
        pair();
      }
      return;
    }
    dispatch({
      type: "pairingDeclined",
      message: typeof message === "string" && message.length > 0 ? message.slice(0, MAX_DETAIL) : null,
    });
  }

  function pair(): void {
    const wc = walletConnect;
    if (!wc) {
      return;
    }
    restoreRead = false;
    pairingStale = false;
    const run = (pairingRun += 1);
    void (async () => {
      try {
        const proposal = await wc.connect();
        if (disposed || run !== pairingRun) {
          return;
        }
        dispatch({ type: "pairingStarted", uri: proposal.uri ?? "" });
        const session = await proposal.approval();
        if (!disposed && run === pairingRun) {
          onApproved(session);
        }
      } catch (err) {
        if (!disposed && run === pairingRun) {
          onPairingFailed(err);
        }
      }
    })();
  }

  // Waits for the wallet to answer a ping: "gone" when the relay says the session no longer exists.
  function pingWithin(wc: SignClientLike, topic: string): Promise<"ok" | "timeout" | "gone"> {
    return new Promise((resolve) => {
      const timer = env.setTimeout(() => resolve("timeout"), PING_MS);
      wc.ping({ topic }).then(
        () => {
          env.clearTimeout(timer);
          resolve("ok");
        },
        () => {
          env.clearTimeout(timer);
          resolve("gone");
        },
      );
    });
  }

  // The liveness probe: a real authorised read through the page's own client, silent either way.
  // Not tracked and never dispatched on, so it cannot show the no-reply hint or re-render anything.
  function readWithin(live: GnusClient): Promise<"answered" | "silent" | "refused" | "error"> {
    return new Promise((resolve) => {
      const timer = env.setTimeout(() => resolve("silent"), NO_REPLY_MS);
      live.getAccounts().then(
        () => {
          env.clearTimeout(timer);
          resolve("answered");
        },
        (err: unknown) => {
          env.clearTimeout(timer);
          resolve(normalizeError(err).kind === "unauthorized" ? "refused" : "error");
        },
      );
    });
  }

  function stopLiveness(): void {
    if (livenessTimer !== null) {
      env.clearTimeout(livenessTimer);
      livenessTimer = null;
    }
  }

  function scheduleLiveness(): void {
    if (livenessTimer !== null || disposed || !wcSession || env.isVisible?.() === false) {
      return;
    }
    livenessTimer = env.setTimeout(() => {
      livenessTimer = null;
      void checkLiveness();
    }, LIVENESS_MS);
  }

  // One read that gets no answer within the shared bound, or a refusal, ends the session the same
  // way a restore that finds it gone does. A miss while the page itself is offline says nothing
  // about the wallet. A revoked wallet still answers pings, which is why the probe is a read.
  async function checkLiveness(): Promise<void> {
    const wc = walletConnect;
    const topic = wcSession?.topic;
    const live = client;
    if (!wc || !topic || !live) {
      return;
    }
    // The handshake's waits belong to the wallet or the user, not to a revoke: a first read the
    // wallet may still be prompting for, or a startingUp retry, must not be judged as a miss.
    if (state.phase !== "ready" && state.phase !== "switching" && state.phase !== "notResponding") {
      scheduleLiveness();
      return;
    }
    // A wallet serving one of the page's own requests is busy, not revoked — a submit can hold it
    // for a minute — so it is judged only once the page asks nothing.
    if (requestInFlight()) {
      scheduleLiveness();
      return;
    }
    const answer = await readWithin(live);
    if (disposed || wcSession?.topic !== topic) {
      return;
    }
    if (answer === "answered" || answer === "error") {
      scheduleLiveness();
      return;
    }
    // A request that began while the probe waited makes a miss meaningless; a revoke then surfaces
    // through that request's own failure.
    if (answer === "silent" && (requestInFlight() || !wc.isOnline())) {
      scheduleLiveness();
      return;
    }
    dropSessionAndPair();
  }

  // The session is gone on the wallet side: end it here too and ask for a fresh code.
  function dropSessionAndPair(): void {
    stopLiveness();
    const topic = wcSession?.topic ?? pendingSession?.topic;
    wcSession = null;
    pendingSession = null;
    pairingRun += 1;
    client?.close();
    client = null;
    if (topic) {
      walletConnect?.disconnect({ topic, reason: END_REASON }).catch(() => {});
    }
    pair();
  }

  async function restore(session: WcSession): Promise<void> {
    const wc = walletConnect;
    if (!wc) {
      return;
    }
    const run = (pairingRun += 1);
    pendingSession = session;
    dispatch({ type: "restoreStarted" });
    const answer = await pingWithin(wc, session.topic);
    if (disposed || run !== pairingRun) {
      return;
    }
    if (answer === "ok") {
      pendingSession = null;
      restoreRead = true;
      attachSession(session, false);
    } else if (answer === "timeout") {
      dispatch({ type: "walletOffline" });
    } else {
      dropSessionAndPair();
    }
  }

  // The newest unexpired session that is GeniusWallet; every other stored session is ended, one provider per session.
  function newestStored(wc: SignClientLike): WcSession | null {
    const now = Date.now() / 1000;
    const sessions = wc.getSessions();
    const usable = sessions
      .filter((session) => session.expiry > now && wcModule?.classifyNamespaces(session) === "ok")
      .sort((a, b) => b.expiry - a.expiry);
    for (const other of sessions.filter((session) => session !== usable[0])) {
      wc.disconnect({ topic: other.topic, reason: END_REASON }).catch(() => {});
    }
    return usable[0] ?? null;
  }

  function disconnect(): void {
    stopLiveness();
    const topic = wcSession?.topic ?? pendingSession?.topic;
    wcSession = null;
    pendingSession = null;
    pairingRun += 1;
    client?.close();
    client = null;
    if (topic) {
      walletConnect?.disconnect({ topic, reason: END_REASON }).catch(() => {});
    }
    dispatch({ type: "sessionEnded" });
  }

  async function startBrowserPath(): Promise<void> {
    let wc: SignClientLike | null = null;
    try {
      const loaded = env.loadWalletConnect ? await env.loadWalletConnect() : null;
      wc = loaded ? await loaded.createClient() : null;
      wcModule = loaded;
    } catch {
      wc = null;
    }
    if (disposed) {
      void wc?.close();
      return;
    }
    if (!wc) {
      dispatch({ type: "detected", choice: "walletconnect" });
      return;
    }
    walletConnect = wc;
    cleanups.push(closeWalletConnect);
    // The relay replays a session_delete that arrived while the page was away. Before the transport attaches,
    // nothing else watches for it, and the machine would sit on "Wallet offline" with a stored session that no longer exists.
    const onStoredSessionDeleted = ({ topic }: { topic: string }): void => {
      if (disposed || wcSession !== null || pendingSession?.topic !== topic) {
        return;
      }
      pendingSession = null;
      pair();
    };
    wc.on("session_delete", onStoredSessionDeleted);
    cleanups.push(() => wc.off("session_delete", onStoredSessionDeleted));
    dispatch({ type: "transportChosen", transport: "walletconnect" });
    const stored = newestStored(wc);
    if (stored) {
      await restore(stored);
    } else {
      pair();
    }
  }

  function start(): void {
    if (started) {
      return;
    }
    started = true;
    const detection = detectTransport(env, { hasActiveWalletConnectSession: () => wcSession !== null });
    cleanups.push(() => detection.dispose());
    cleanups.push(detection.onNotReady(() => dispatch({ type: "noBridge" })));
    env.win.addEventListener("visibilitychange", onVisible);
    cleanups.push(() => env.win.removeEventListener("visibilitychange", onVisible));
    cleanups.push(
      detection.onSwitch(() => {
        if (!disposed) {
          closeWalletConnect();
          dispatch({ type: "lateInjection" });
          attach(createInjectedTransport(env.win), "injected");
        }
      }),
    );
    void detection.choice.then((choice) => {
      if (disposed) {
        return;
      }
      if (choice === "injected") {
        dispatch({ type: "detected", choice });
        attach(createInjectedTransport(env.win), "injected");
      } else {
        void startBrowserPath();
      }
    });
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    retry: () => (pendingSession ? void restore(pendingSession) : connect({ type: "connectStarted" })),
    disconnect,
    connectAgain: () => (walletConnect && !wcSession ? pair() : connect({ type: "connectAgain" })),
    tryNow() {
      stopRetryTimer();
      retryStep = 0;
      readAccounts();
    },
    getClient: () => client,
    track,
    report: (error) => dispatch({ type: "errorReported", error, source: "query" }),
    dispose() {
      disposed = true;
      listeners.clear();
      stopRetryTimer();
      stopLiveness();
      for (const cleanup of cleanups.splice(0)) {
        cleanup();
      }
    },
  };
}

const stores = new WeakMap<object, SessionStore>();

let loadWalletConnect: WalletConnectLoader = () => import("../gnus/transport/walletconnect");

/** For the dev server only: swaps the real WalletConnect code for a fake relay. Production code never calls it. */
export function setWalletConnectLoader(loader: WalletConnectLoader): void {
  loadWalletConnect = loader;
}

/** One store per window, made on first use and never at import. */
export function getSessionStore(win: Window = window): SessionStore {
  let store = stores.get(win);
  if (!store) {
    store = createSessionStore({
      win: win as unknown as DetectEnv["win"],
      isVisible: () => win.document.visibilityState === "visible",
      userAgent: win.navigator.userAgent,
      loadWalletConnect: () => loadWalletConnect(),
      setTimeout: (fn, ms) => win.setTimeout(fn, ms),
      clearTimeout: (id) => win.clearTimeout(id as number),
    });
    stores.set(win, store);
  }
  return store;
}
