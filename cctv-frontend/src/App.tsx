import { createBrowserRouter, RouterProvider, Navigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import { RequireAuth, RequireAdmin } from './components/RouteGuards';

// Pages
import LoginPage from './pages/LoginPage';
import StationSelectorPage from './pages/StationSelectorPage';
import LiveViewPage from './pages/LiveViewPage';
import AddNVRPage from './pages/AddNVRPage';
import UserManagementPage from './pages/UserManagementPage';
import AddUserPage from './pages/AddUserPage';

import AdminDashboardPage from './pages/AdminDashboardPage';
import PlaybackPage from './pages/PlaybackPage';
import DownloadPage from './pages/DownloadPage';
import GeographicAreasPage from './pages/GeographicAreasPage';
import CustomGridsPage from './pages/CustomGridsPage';

import { SocketProvider } from './components/SocketProvider';
import { useThemeStore } from './store/useThemeStore';

const router = createBrowserRouter([
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/',
    element: <RequireAuth />,
    children: [
      {
        path: '/',
        element: <Navigate to="/stations" replace />,
      },
      {
        path: '/stations',
        element: <StationSelectorPage />,
      },
      {
        path: '/live/:stationId',
        element: <LiveViewPage />,
      },
      {
        path: '/grids',
        element: <CustomGridsPage />,
      },
      {
        path: '/grids/:gridId',
        element: <CustomGridsPage />,
      },
      {
        path: '/playback',
        element: <PlaybackPage />,
      },
      {
        path: '/playback/download',
        element: <DownloadPage />,
      },
      {
        path: '/admin',
        element: <RequireAdmin />,
        children: [
          {
            index: true,
            element: <AdminDashboardPage />,
          },
          {
            path: 'nvrs/add',
            element: <AddNVRPage />,
          },
          {
            path: 'nvrs/edit/:nvrId',
            element: <AddNVRPage />,
          },
          {
            path: 'geographic-areas',
            element: <GeographicAreasPage />,
          },
          {
            path: 'users',
            element: <UserManagementPage />,
          },
          {
            path: 'users/add',
            element: <AddUserPage />,
          },
          {
            path: 'users/edit/:userId',
            element: <AddUserPage />,
          },
        ],
      },
    ],
  },
]);


function App() {
  const theme = useThemeStore((s) => s.theme);

  return (
    <SocketProvider>
      <RouterProvider router={router} />
      <Toaster position="bottom-right" theme={theme} richColors />
    </SocketProvider>
  );
}


export default App;
