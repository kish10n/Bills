// v1.10.81 - a welcome for new users at the top of the Dashboard (asked for by
// the maintainer): thanks them, and whoever told them about the app, says it
// is free for good. On the page, not a popup; shown until closed and only
// while the business has fewer than 10 invoices.
import { useState } from 'react';
import { Share2, X } from 'lucide-react';
import HelpButton from './HelpButton';

const HIDE_FROM_INVOICES = 10;
const KEY = 'vbill_welcomeCard';
const SHARE_TEXT = 'I use V-Bill for my GST invoices. It is free, works offline and keeps the data on your own PC: https://github.com/kish10n/Bills';

const isClosed = () => { try { return localStorage.getItem(KEY) === 'closed'; } catch { return false; } };

export default function WelcomeCard({ invoiceCount }) {
  const [closed, setClosed] = useState(isClosed);
  if (closed || invoiceCount >= HIDE_FROM_INVOICES) return null;
  const close = () => {
    try { localStorage.setItem(KEY, 'closed'); } catch { /* private mode */ }
    setClosed(true);
  };
  return (
    <section className="welcome-card" aria-labelledby="welcome-card-title">
      <button type="button" className="welcome-card-close" onClick={close} aria-label="Close the welcome note" title="Close the welcome note">
        <X size={18} />
      </button>
      <h2 id="welcome-card-title">Thank you for choosing V-Bill <HelpButton title="The welcome note" doc="dashboard#welcome-card" size={16} /></h2>
      <p className="welcome-card-lead">
        And thank you to whoever told you about it. This app grows
        because shop owners, accountants and CAs recommend it to each other.
      </p>
      <ul className="welcome-card-points">
        <li><strong>Free, for good.</strong> No subscription, no ads, no locked features.</li>
        <li><strong>Your data stays yours.</strong> Everything is saved on this PC and works offline.</li>
        <li><strong>New features every month, bug fixes every week.</strong> Tell us what you need on GitHub (Support &amp; About).</li>
      </ul>
      <div className="welcome-card-actions">
        <a className="welcome-card-btn" href={`https://wa.me/?text=${encodeURIComponent(SHARE_TEXT)}`} target="_blank" rel="noopener noreferrer" title="Tell others about the app on WhatsApp">
          <Share2 size={16} /> Share on WhatsApp
        </a>
        <button type="button" className="welcome-card-btn welcome-card-btn-quiet" onClick={close} title="Close this note and start billing">Start billing</button>
      </div>
    </section>
  );
}
