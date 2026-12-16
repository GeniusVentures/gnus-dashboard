# Testing the dashboard

Three levels, cheapest first. Level 1 needs nothing but this repository. Level 2
adds a real GeniusWallet and covers the pairing and read paths. Level 3 pays for a
job. A fourth section covers the deployed preview.

Everything here runs with [Yarn](https://yarnpkg.com/). Node must match
`.nvmrc` (22); with a newer Node, Yarn refuses to run scripts and you need
`yarn --ignore-engines <script>`.

## Level 1 — no wallet, no network

These are the same commands CI runs (`.github/workflows/ci.yml`):

```bash
yarn                                      # install dependencies
yarn tsc -p tsconfig.strict.json          # type check
yarn lint                                 # ESLint
yarn test                                 # Jest, all suites
GNUS_CONTRACT_FACTORY=__tests__/contract/factories/walletconnect.js \
  yarn test --ci __tests__/contract       # the same contract suites through the
                                          # real WalletConnect transport factory
yarn build                                # static export into out/
yarn test:e2e                             # serves out/ and runs Cypress on it
yarn test:csp                             # the export under the real CSP
node scripts/serve-out.js node scripts/check-deploy.js http://127.0.0.1:4173
```

`yarn test:e2e` and `yarn test:csp` both need `yarn build` first; both start
their own server on port 4173 and stop it after the run.

Two things that make the e2e suites fail for environmental reasons, not bugs:

- The Cypress specs that visit the page without a wallet expect the build to
  have **no** WalletConnect project id (that is how CI builds it). If your
  `.env.local` sets `NEXT_PUBLIC_WC_PROJECT_ID`, the export carries it, the
  connect screens change, and four specs (`a11y`, `connect`, `hostile`,
  `walletconnect`) plus `test:csp` fail. Build with the variable unset for
  these runs.
- The mock below never ships in a production build: `yarn build` refuses when
  `NEXT_PUBLIC_GNUS_MOCK=1` is set.

### The mock wallet and the fake relay

`lib/gnus/mock` is a fake GeniusWallet plus a fake WalletConnect relay that run
inside the page. With them you can drive every pairing, estimate, submit,
confirm, refusal and revoke path without any wallet or network:

```bash
NEXT_PUBLIC_GNUS_MOCK=1 yarn dev          # http://127.0.0.1:3000
```

URL parameters pick the behaviour:

- `?gnusWc=<profile>` — the fake relay (the wallet side of the pairing):
  `approve`, `decline`, `notGenius` (approves but without the gnus methods),
  `oldGenius` (only some methods), `proposalExpires` (never answered),
  `offline` (nothing answered), `walletEnds` (the wallet ends the session),
  `latency` (replies 70 s late), `dropEvents`, `zombie` (submits but the reply
  never arrives). By hand the relay answers by itself after two seconds and
  ends the session after eight.
- `?gnusMock=<profile>` — the wallet behind the relay, once connected:
  `today` (default; what the wallet answers today), `populated` (every SDK
  field filled), `allNulls`, `bigAmounts` (amounts above 2^53), `jobHistory`,
  `jobResults`, `hostileText`, `connectRejected`, `rejectConfirm` (the user
  rejects the confirm; submit answers 4001 and nothing burns), `connectPrompt`
  (an unanswered connect prompt, for a stable gate screen), `insufficientBalance`
  (balance below cost), `bridgeFailed`, `unconfirmedSubmit`,
  `bridgedNotProcessedStatus`, `bridgedNotProcessedError`, `manualConfirm`
  (the native confirm stays open until answered; the Cypress specs answer it
  through the mock provider's `controls.answerConfirm`), `walletStopsMidSubmit`,
  and more — `lib/gnus/mock/profiles.ts` is the full list with one-line
  descriptions.

Both parameters combine, e.g. `?gnusWc=approve&gnusMock=insufficientBalance`.

## Level 2 — the dashboard against a real GeniusWallet

What the wallet needs:

- A GeniusWallet build from the GitHub releases of the GeniusWallet repository
  (or a debug build of the wallet from source). Use a throwaway test wallet.
- The release defaults to the staging SDK network; nothing to change there.
- Sepolia as the paying network: turn on Developer mode in the wallet's settings
  (testnets are hidden without it) and select Ethereum Sepolia.

What the page needs: a Reown project id in `.env.local` (never committed):

```bash
# .env.local
NEXT_PUBLIC_WC_PROJECT_ID=<your dev project id>

yarn dev                                  # serves http://127.0.0.1:3000
```

Origin rules decide which wallet pairs with which page:

- A **release** wallet only pairs with origins that WalletConnect Verify marks
  valid — in practice the deployed preview or production URL. Pairing it with
  `localhost` fails with "This site could not be verified".
- A **debug** wallet build (built from source with dev tools on) also accepts
  the loopback origin (`http://localhost:3000` or `http://127.0.0.1:3000`).

To pair: the page shows *Connect GeniusWallet* with a QR code and a *Copy
link* button. Copy the link, in the wallet open WalletConnect, choose *Enter
URI Manually*, paste, *Allow*, then approve the requested methods.

Walk checklist (each item is one sitting, in order):

1. Pair and approve the scope; the wallet's Settings → Connected sites lists
   the page.
2. `gnus_getAccounts`: the header shows the earning account, the paying
   account and the network.
3. Estimate with a job JSON: cost in GNUS, the paying wallet's GNUS balance,
   gas.
4. listJobs and getEarnings render (per-account earnings are "not available
   yet"; the node balance and processed count are).
5. Zero-GNUS refusal: with an unfunded paying wallet, *Pay and submit* stays
   disabled and the page states the shortfall; the wallet never shows a
   confirm drawer.
6. Reload: the session is kept, the accounts chips come back without pairing.
7. Revoke in the wallet (Settings → Connected sites → Revoke): the page
   notices within about 45 s and offers a fresh pairing code; re-pair and
   confirm `gnus_getAccounts` answers again.
8. Leave the page idle for a while, then reload: session restored.

## Level 3 — paying for a job

What the paying account needs for a submit to go through: a GNUS token balance
at least the job cost **and** ETH for gas, both on Sepolia (the wallet refuses
earlier — a failed gas estimate or a balance below cost stops the submit before
any confirm drawer), Sepolia selected, and the SDK node ready on staging.

Payment is an ERC-20 burn on Sepolia: the wallet signs a `bridgeOut(...)`
transaction against the GNUS token contract (address in the wallet's bundled
`assets/json/tokens/eth_test_net.json`, loaded per network from
`assets/json/networks/networks.json`) and sends it to the network's RPC. The
job then runs on the SDK network.

### Route A — a local Sepolia fork (no real funds)

[Foundry's](https://getfoundry.sh/) anvil can serve a local fork of Sepolia that
the wallet can be pointed at without rebuilding it:

```bash
foundryup                                 # installs anvil/cast into ~/.foundry
~/.foundry/bin/anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com \
  --port 8545
```

Fund the paying address on the fork (all local; the public chain is only read):

```bash
RPC=http://127.0.0.1:8545
GNUS_CONTRACT=0x9af8050220D8C355CA3c6dC00a78B474cd3e3c70  # GNUS on Sepolia
PAYER=<your paying address>

~/.foundry/bin/cast rpc anvil_setBalance $PAYER 0x1000000000000000000 --rpc-url $RPC
OWNER=$(~/.foundry/bin/cast call $GNUS_CONTRACT "owner()(address)" --rpc-url $RPC)
~/.foundry/bin/cast rpc anvil_impersonateAccount $OWNER --rpc-url $RPC
~/.foundry/bin/cast rpc anvil_setBalance $OWNER 0x8AC7230489E80000 --rpc-url $RPC  # the real owner holds ~0 ETH; without gas the mint fails
~/.foundry/bin/cast send $GNUS_CONTRACT "mint(address,uint256)" $PAYER 1000000000000000000 \
  --from $OWNER --unlocked --rpc-url $RPC
```

Point the wallet at the fork: in the unpacked release, edit
`data/flutter_assets/assets/json/networks/networks.json` and set Ethereum
Sepolia's `rpcUrl` to `http://127.0.0.1:8545`. Networks are read from that
file at every start; re-select Sepolia once in the wallet afterwards (the
restored selection only matches the exact saved RPC URL). Then run the Level 2
walk with a funded balance and confirm the drawer.

Expect the confirm drawer, the signature, and the burn landing on the fork
only — check `cast receipt <burnTxHash> --rpc-url $RPC`. Nothing moves on
public Sepolia. The real bridge never sees a fork burn, so the wallet waits up
to a minute for the token credit and then processes the job anyway; the submit
reports `submitted`, or `bridgedNotProcessed` with the burn hash if the SDK
side balked. Either proves the payment leg. A full submit (burn, the ~60 s
credit wait, SDK processing) can outlive the page's liveness probe budget:
mid-payment the page may drop the session ("This site was disconnected during
the payment") and show a fresh pairing code. That is expected here — re-pair,
and the page recovers the real outcome (`submitted`, with the burn hash).
Fork state lives in memory: keep
anvil running for the session, or pass `--state <file>` to persist it.

### Route B — real Sepolia funds

Faucet ETH plus GNUS on Sepolia. The token's `mint` is owner-gated, so ask the
token contract's owner (`cast call $GNUS_CONTRACT "owner()(address)"`) to mint test
GNUS to the paying address.

## The PR preview and check-deploy

`.github/workflows/deploy.yml` publishes the export to Cloudflare Pages: a push
to `main` deploys production, a pull request from this repository deploys a
preview at `pr-<number>`, fork PRs never deploy.

`scripts/check-deploy.js` verifies a served export — the local server, a
preview or production — against `scripts/headers.js`. It fetches `/`,
`/submit`, `/jobs`, a job detail URL and `/earnings`, and expects 200 HTML
with exactly the configured security headers and only the right CSP header; a
revalidate-style `Cache-Control` on HTML (never immutable); a 404 on an unknown
path that serves the 404 page; and an immutable `Cache-Control` on a
`/_next/static` asset:

```bash
node scripts/check-deploy.js https://pr-<number>-<project>.pages.dev
```

## Known gap: wallet Revoke sends no disconnect

GeniusWallet's *Connected sites → Revoke* removes its own record but does not
send a WalletConnect session delete. The SDK session stays alive, pings still
answer, and `gnus_*` requests are silently dropped. The page therefore probes
liveness with a real authorised read roughly every 30 s (with a 15 s answer
budget) and re-pairs with a fresh code when it goes unanswered — that is why
step 7 of the walk takes up to about 45 s, and why a revoked-but-silent wallet
never produces an error dialog.
