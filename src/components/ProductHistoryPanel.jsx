import { useEffect, useState } from 'react';
import { formatCurrency, parseLocalDate } from '../utils';
import { productHistory } from '../utils/productHistory';
import { getAllBills, getAllPurchases, getAllDebitNotes } from '../store';
import { toast } from './Toast';
import HelpButton from './HelpButton';

const dateText = (d) => (d ? parseLocalDate(d).toLocaleDateString('en-IN') : '-');

function HistoryTable({ title, empty, rows, totals, showBusiness, unit }) {
  return (
    <div style={{ marginTop: '0.75rem' }}>
      <h4 style={{ margin: '0 0 0.25rem', fontSize: '0.82rem', fontWeight: 600 }}>{title}</h4>
      {!rows.length ? (
        <p className="text-muted" style={{ margin: 0, fontSize: '0.8rem' }}>{empty}</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table" style={{ marginBottom: 0 }} aria-label={`${title} history`}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Party</th>
                {showBusiness && <th>Business</th>}
                <th>Bill no.</th>
                <th style={{ textAlign: 'right' }}>Qty</th>
                <th style={{ textAlign: 'right' }}>Rate</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const sub = [r.sublabel, r.voucherNo].filter(Boolean).join(' · ');
                return (
                  <tr key={r.key}>
                    <td className="text-muted">{dateText(r.date)}</td>
                    <td>{r.party || '-'}</td>
                    {showBusiness && <td className="text-muted">{r.business}</td>}
                    <td>
                      {r.billNo ? <span className="invoice-badge">{r.billNo}</span> : <span className="text-muted">-</span>}
                      {sub && <div className="text-muted" style={{ fontSize: '0.72rem', marginTop: 2 }}>{sub}</div>}
                    </td>
                    <td style={{ textAlign: 'right' }}>{r.quantity} {r.unit}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(r.rate, r.currency)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrency(r.amount, r.currency)}</td>
                  </tr>
                );
              })}
              {totals.map((t) => (
                <tr key={`total:${t.currency}`} className="font-bold">
                  <td>Total</td>
                  <td />
                  {showBusiness && <td />}
                  <td />
                  <td style={{ textAlign: 'right' }}>{t.quantity} {unit}</td>
                  <td />
                  <td style={{ textAlign: 'right' }}>{formatCurrency(t.amount, t.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function ProductHistoryPanel({ product }) {
  const [state, setState] = useState({ status: 'loading' });
  const unit = product.unit || 'Nos';

  useEffect(() => {
    let alive = true;
    Promise.all([getAllBills(), getAllPurchases(), getAllDebitNotes()])
      .then(([bills, purchases, debitNotes]) => {
        if (!alive) return;
        setState({
          status: 'ready',
          result: productHistory(product, { bills: bills || [], purchases: purchases || [], debitNotes: debitNotes || [] }),
        });
      })
      .catch(() => {
        if (!alive) return;
        setState({ status: 'error' });
        toast('Failed to load product history', 'error');
      });
    return () => { alive = false; };
  }, [product]);

  return (
    <div id={`product-history-${product.id}`} style={{ textAlign: 'left', whiteSpace: 'normal' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
        <strong style={{ fontSize: '0.9rem' }}>{product.name}</strong>
        <HelpButton title="Sales and purchase history" doc="products#product-history" size={15} />
      </div>
      {state.status === 'loading' && (
        <p className="text-muted" style={{ margin: '0.5rem 0 0', fontSize: '0.8rem' }}>Loading history…</p>
      )}
      {state.status === 'error' && (
        <p className="text-muted" style={{ margin: '0.5rem 0 0', fontSize: '0.8rem' }}>Could not load this product&apos;s history.</p>
      )}
      {state.status === 'ready' && (
        <>
          <HistoryTable title="Sales" empty="No sales yet." rows={state.result.sales.rows} totals={state.result.sales.totals}
            showBusiness={state.result.showBusiness} unit={unit} />
          <HistoryTable title="Purchases" empty="No purchases yet." rows={state.result.purchases.rows} totals={state.result.purchases.totals}
            showBusiness={state.result.showBusiness} unit={unit} />
        </>
      )}
    </div>
  );
}
