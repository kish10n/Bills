import { useEffect, useState } from 'react';
import { formatCurrency, parseLocalDate, isCancelledBill } from '../utils';
import { productHistory } from '../utils/productHistory';
import { getAllBills, getAllPurchases, getAllDebitNotes, getAllProfiles } from '../store';
import { toast } from './Toast';
import HelpButton from './HelpButton';
import PrintPreviewModal from './PrintPreviewModal';
import { billPdfBlob, billPdfName } from '../utils/billPdf';
import { applyLiveBusinessHeader } from '../utils/billProfile';
import { downloadBlob } from '../utils/share';

const dateText = (d) => (d ? parseLocalDate(d).toLocaleDateString('en-IN') : '-');

function HistoryTable({ title, empty, rows, totals, showBusiness, unit, onOpenBill }) {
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
                      {r.billNo ? (onOpenBill
                        ? (
                          <button type="button" className="link-btn" title="View bill"
                            aria-label={`View bill ${r.billNo}`} onClick={() => onOpenBill(r)}>
                            {r.billNo}
                          </button>
                        )
                        : <span className="invoice-badge">{r.billNo}</span>)
                        : <span className="text-muted">-</span>}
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

export default function ProductHistoryPanel({ product, onPrint }) {
  const [state, setState] = useState({ status: 'loading' });
  const [viewBill, setViewBill] = useState(null);
  const unit = product.unit || 'Nos';

  useEffect(() => {
    let alive = true;
    Promise.all([getAllBills(), getAllPurchases(), getAllDebitNotes(), getAllProfiles().catch(() => [])])
      .then(([bills, purchases, debitNotes, profiles]) => {
        if (!alive) return;
        setState({
          status: 'ready',
          bills: bills || [],
          profiles: profiles || [],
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

  const downloadBill = async (bill) => {
    try {
      downloadBlob(await billPdfBlob(bill, state.profiles || []), billPdfName(bill));
      toast(`${bill.invoiceNumber} downloaded`, 'success');
    } catch (err) {
      console.error('Invoice download failed:', err);
      toast('The PDF could not be made. Open the invoice and use Save PDF.', 'error');
    }
  };

  const onOpenBill = (row) => setViewBill(state.bills.find((b) => b.id === row.billId));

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
            showBusiness={state.result.showBusiness} unit={unit} onOpenBill={onOpenBill} />
          <HistoryTable title="Purchases" empty="No purchases yet." rows={state.result.purchases.rows} totals={state.result.purchases.totals}
            showBusiness={state.result.showBusiness} unit={unit} />
        </>
      )}
      {viewBill?.data && (
        <PrintPreviewModal
          isOpen
          onClose={() => setViewBill(null)}
          onPrint={() => onPrint(viewBill)}
          onDownloadPdf={() => downloadBill(viewBill)}
          cancelled={isCancelledBill(viewBill)}
          einvoice={viewBill.einvoice}
          profile={applyLiveBusinessHeader(viewBill.data.profile, state.profiles || [])}
          client={viewBill.data.client || {}}
          details={viewBill.data.details || {}}
          items={viewBill.data.items || []}
          totals={viewBill.data.totals || {}}
          invoiceType={viewBill.invoiceType || viewBill.data.invoiceType || 'tax-invoice'}
          customTerms={viewBill.data.customTerms}
          customNotes={viewBill.data.customNotes}
          extraSections={viewBill.data.extraSections || []}
          invoiceOptions={viewBill.data.invoiceOptions || {}}
          payments={viewBill.payments}
        />
      )}
    </div>
  );
}
