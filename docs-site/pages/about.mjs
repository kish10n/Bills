// About - the docs-site twin of the app's About page (src/components/SupportView.jsx).
// Keep the two saying the same things.
import { SITE } from '../site.mjs';

export default [
{
  slug: 'support',
  title: 'About',
  nav: 'About',
  lead: 'Who makes V-Bill, and where its source code lives.',
  body: `
<section id="about">
<h2>About V-Bill</h2>
<p>V-Bill is a free, offline GST billing app for small businesses. It is developed by <a href="${SITE.publisher.url}">Codegravy Infotech</a>. No ads, no account, no locked features, and your invoices never leave your computer.</p>
<p>Based on Free GST Billing by DiceCodes.</p>
<p>The full source code is on <a href="${SITE.repo}">GitHub</a> under the MIT licence.</p>
</section>
`,
},
];
