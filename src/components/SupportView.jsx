// About page: who makes V-Bill, and where the source lives.
import { Heart } from 'lucide-react';
import PageHeader from './PageHeader';

const REPO = 'https://github.com/kish10n/Bills';

export default function SupportView() {
  const card = { padding: '1.25rem 1.5rem' };

  return (
    <div className="dashboard-container">
      <PageHeader
        title="About"
        subtitle="Who makes V-Bill"
      />

      <div className="glass-panel" style={{ ...card, marginBottom: '1.25rem', display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
        <Heart size={28} style={{ color: '#e11d48', flexShrink: 0, marginTop: 2 }} />
        <div>
          <h3 style={{ margin: '0 0 0.4rem', fontSize: '1.05rem' }}>V-Bill</h3>
          <p style={{ margin: '0 0 0.6rem', color: 'var(--text-secondary)', lineHeight: 1.6, maxWidth: '70ch' }}>
            V-Bill is a free, offline GST billing app. Developed by <b>Codegravy Infotech</b>.
            No ads, no account, no locked features, and your invoices never leave this computer.
          </p>
          <p style={{ margin: '0 0 0.6rem', color: 'var(--text-muted)', lineHeight: 1.6, maxWidth: '70ch', fontSize: '0.85rem' }}>
            Based on Free GST Billing by DiceCodes.
          </p>
          <a href={REPO} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>
            {REPO.replace('https://', '')}
          </a>
        </div>
      </div>
    </div>
  );
}
