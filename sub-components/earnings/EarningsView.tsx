import React from "react";
import Head from "next/head";
import { GnusError } from "../../lib/gnus/errors";
import { METHODS } from "../../lib/gnus/schema";
import type { Earnings } from "../../lib/gnus/schema";
import Amount from "../shared/Amount";
import { useSession } from "../wallet/SessionProvider";
import { useAccountQuery } from "../wallet/useAccountQuery";

const UNEXPECTED = "GeniusWallet returned an unexpected error.";

const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

const Spinner: React.FC<{ text: string }> = ({ text }) => (
  <span role="status">
    <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
    {text}
  </span>
);

const EarningsBody: React.FC = () => {
  const { state } = useSession();
  const accounts = state.accounts;
  const query = useAccountQuery(
    "earnings",
    { method: METHODS.getEarnings, accountsOf: (earnings: Earnings) => earnings.sdkAddress },
    async (client) => client.getEarnings({}),
    { refetchOnWindowFocus: true },
  );
  const unit = accounts?.unit;
  if (!accounts || !unit) {
    return null;
  }
  if (query.isPending) {
    return <Spinner text="Loading your earnings" />;
  }
  if (query.isError) {
    return (
      <div role="alert" className="empty-state">
        <h2 className="h4">Couldn&apos;t load your earnings</h2>
        <p>{query.error instanceof GnusError ? query.error.message : UNEXPECTED}</p>
        <button type="button" className="btn btn-primary" onClick={() => void query.refetch()}>
          Retry
        </button>
      </div>
    );
  }
  const { data } = query;
  const { history } = data.earned;
  return (
    <>
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
        <div>
          <div className="small text-body-secondary mb-1">
            Node account balance, held on the SuperGenius network &mdash; not by the wallet that pays
          </div>
          <div className="hero-metric">
            <Amount value={data.balance} decimals={unit.decimals} />
            <span className="unit">{unit.symbol}</span>
          </div>
        </div>
        <div className="d-flex flex-column align-items-end gap-2">
          <span
            className="status-pill"
            data-status={data.processing.isProcessing ? "active" : "idle"}
          >
            {data.processing.isProcessing ? "Processing jobs" : "Idle"}
          </span>
          <div className="d-flex align-items-center gap-2 small text-body-secondary">
            <span role="status">Updated {stamp.format(new Date(query.dataUpdatedAt))}</span>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Refresh
            </button>
          </div>
        </div>
      </div>
      <dl className="earnings-tiles">
        <div className="earn-tile">
          <dt className="tile-heading">
            <span className="tile-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 19h16M5 15l4-5 4 3 6-7" />
              </svg>
            </span>
            <span className="tile-caption">Node account balance (SGNUS)</span>
          </dt>
          <dd>
            <span className="tile-value">
              <Amount value={data.balance} decimals={unit.decimals} symbol={unit.symbol} />
            </span>
            <span className="tile-note">Held by the node account on the SuperGenius network, not by the wallet that pays.</span>
          </dd>
        </div>
        <div className="earn-tile">
          <dt className="tile-heading">
            <span className="tile-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="4" width="16" height="16" rx="2" />
                <path d="M9 9h6v6H9z" />
              </svg>
            </span>
            <span className="tile-caption">Jobs processed</span>
          </dt>
          <dd>
            <span className="tile-value">
              <Amount value={data.processing.jobsProcessed} decimals={0} />
            </span>
            {data.processing.jobsProcessed === null ? (
              <span className="tile-note">The network doesn&apos;t report processed jobs per account yet.</span>
            ) : null}
          </dd>
        </div>
        <div className="earn-tile">
          <dt className="tile-heading">
            <span className="tile-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="8" />
                <path d="M12 8v4l3 2" />
              </svg>
            </span>
            <span className="tile-caption">Earned in total</span>
          </dt>
          <dd>
            <span className="tile-value">
              <Amount value={data.earned.total} decimals={unit.decimals} symbol={unit.symbol} />
            </span>
            {data.earned.total === null ? (
              <span className="tile-note">The network doesn&apos;t report earnings per account yet.</span>
            ) : null}
          </dd>
        </div>
      </dl>
      <p className="small text-body-secondary">
        These figures cover this account only, not its child accounts.
      </p>
      <h2 className="h4 mt-4 section-heading">Earnings history</h2>
      {history === null ? (
        <div className="empty-state">
          <div className="empty-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19h16M5 15l4-5 4 3 6-7" />
            </svg>
          </div>
          <h2>History not available yet</h2>
          <p>Your earnings history shows up here once the network reports it.</p>
        </div>
      ) : history.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19h16M5 15l4-5 4 3 6-7" />
            </svg>
          </div>
          <h2>No earnings recorded yet</h2>
          <p>Processed jobs land here as they pay out. Submit or process a job to start.</p>
        </div>
      ) : (
        <div className="table-responsive table-panel">
          <table className="table" role="table">
            <caption className="visually-hidden">Earnings history</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Date</th>
                <th scope="col" role="columnheader">Amount</th>
                <th scope="col" role="columnheader">Job id</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {history.map((row, index) => (
                <tr key={`${row.at}:${row.jobId}:${index}`} role="row">
                  <td role="cell">
                    <time dateTime={row.at}>{stamp.format(new Date(row.at))}</time>
                  </td>
                  <td role="cell" data-label="Amount">
                    <Amount value={row.amount} decimals={unit.decimals} symbol={unit.symbol} />
                  </td>
                  <td role="cell" data-label="Job id">{row.jobId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
};

const EarningsView: React.FC = () => {
  const { state } = useSession();
  return (
    <section className="container py-4">
      <Head>
        <title>Earnings | GNUS.AI Dashboard</title>
      </Head>
      <h1 className="display-6 mb-4">Earnings</h1>
      {state.accounts ? <EarningsBody key={state.accounts.node.sdkAddress} /> : null}
    </section>
  );
};

export default EarningsView;
