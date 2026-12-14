import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/app.css';
import { Shell } from './app/Shell.tsx';

/** «Поиск рынка» merged into «Поиск ниш»: all countries, one industry. */
function ToScreenerAll() {
  const p = new URLSearchParams(useLocation().search);
  p.set('scr.all', '1');
  p.set('scr.only', '1');
  return <Navigate to={`/screener?${p}`} replace />;
}

/** The printable profile merged into «Выводы»: old links keep their scope. */
function ToConclusions() {
  const { search } = useLocation();
  return <Navigate to={`/conclusions${search}`} replace />;
}
import { ConclusionsPage } from './pages/conclusions.tsx';
import { OverviewPage } from './pages/overview.tsx';
import { ComparePage } from './pages/compare.tsx';
import { ScreenerPage } from './pages/screener.tsx';
import { RegionsPage } from './pages/regions.tsx';
import { DemandPage } from './pages/demand.tsx';
import { RegulationPage } from './pages/regulation.tsx';
import { ModelPage } from './pages/model.tsx';
import { LocalPage } from './pages/local.tsx';
import { QualityPage } from './pages/quality.tsx';
import { PulsePage } from './pages/pulse.tsx';
import { CostsPage } from './pages/costs.tsx';
import { TourismPage } from './pages/tourism.tsx';
import { OutlookPage } from './pages/outlook.tsx';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

const router = createBrowserRouter([
  {
    path: '/',
    element: <Shell />,
    children: [
      { index: true, element: <Navigate to="/conclusions" replace /> },
      { path: 'conclusions', element: <ConclusionsPage /> },
      { path: 'overview', element: <OverviewPage /> },
      { path: 'compare', element: <ComparePage /> },
      { path: 'screener', element: <ScreenerPage /> },
      { path: 'regions', element: <RegionsPage /> },
      { path: 'finder', element: <ToScreenerAll /> },
      { path: 'pulse', element: <PulsePage /> },
      { path: 'demand', element: <DemandPage /> },
      { path: 'costs', element: <CostsPage /> },
      { path: 'tourism', element: <TourismPage /> },
      { path: 'profile', element: <ToConclusions /> },
      { path: 'regulation', element: <RegulationPage /> },
      { path: 'outlook', element: <OutlookPage /> },
      { path: 'model', element: <ModelPage /> },
      { path: 'local', element: <LocalPage /> },
      { path: 'quality', element: <QualityPage /> },
      { path: '*', element: <Navigate to="/overview" replace /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
