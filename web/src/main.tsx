import '@fontsource-variable/bricolage-grotesque/index.css';
import '@fontsource-variable/instrument-sans/index.css';
import './style.css';
import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';

import { Home } from './home.js';
import { Page } from './parts.js';

// Each page loads only its own code, so the home page is not slowed down by the others.
const Demo = lazy(() => import('./demo.js').then((m) => ({ default: m.Demo })));
const Proof = lazy(() => import('./proof.js').then((m) => ({ default: m.Proof })));
const Introduce = lazy(() => import('./introduce.js').then((m) => ({ default: m.Introduce })));
const Client = lazy(() => import('./client.js').then((m) => ({ default: m.Client })));
const Firm = lazy(() => import('./firm.js').then((m) => ({ default: m.Firm })));

const root = document.getElementById('root');
if (!root) throw new Error('No root');
const page = {
  home: <Home />,
  demo: <Demo />,
  proof: <Proof />,
  introduce: <Introduce />,
  client: <Client />,
  firm: <Firm />,
}[root.dataset.page ?? 'home'];
createRoot(root).render(
  <StrictMode>
    <Suspense
      fallback={
        <Page>
          <p role="status">Loading.</p>
        </Page>
      }
    >
      {page}
    </Suspense>
  </StrictMode>,
);
