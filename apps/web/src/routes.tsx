import { Link, type RouteObject } from 'react-router';
import { Layout } from './Layout.tsx';
import { EvalsPage, evalsLoader } from './pages/Evals.tsx';
import { Inbox, inboxLoader } from './pages/Inbox.tsx';
import { OrderPage, orderLoader } from './pages/Order.tsx';
import { TryPage, tryLoader } from './pages/Try.tsx';
import { LoadError, Loading } from './states.tsx';

const Message = ({ title, children }: { readonly title: string; readonly children: string }) => (
  <div className="space-y-3">
    <title>{`${title} | POGuard`}</title>
    <h1 className="text-2xl font-semibold">{title}</h1>
    <p>{children}</p>
    <Link to="/" className="text-link">
      Go to the inbox
    </Link>
  </div>
);

const page = { errorElement: <LoadError />, hydrateFallbackElement: <Loading /> };

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Inbox />, loader: inboxLoader, ...page },
      { path: '/orders/:id', element: <OrderPage />, loader: orderLoader, ...page },
      { path: '/try', element: <TryPage />, loader: tryLoader, ...page },
      { path: '/evals', element: <EvalsPage />, loader: evalsLoader, ...page },
      { path: '*', element: <Message title="Page not found">The link may be wrong or out of date.</Message> },
    ],
  },
];
