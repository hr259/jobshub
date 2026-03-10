import React from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from 'react-query';
import { Toaster } from 'react-hot-toast';
import { Layout } from './components/Layout';
import { Dashboard } from './pages/Dashboard';
import { CampaignDetail } from './pages/CampaignDetail';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 3,
    },
  },
});

// Placeholder pages
const Campaigns: React.FC = () => (
  <div>
    <h1 className="text-2xl font-bold mb-6">All Campaigns</h1>
    <Dashboard />
  </div>
);

const SMTP: React.FC = () => (
  <div>
    <h1 className="text-2xl font-bold mb-6">SMTP Health</h1>
    <p className="text-gray-500">Detailed SMTP server management</p>
  </div>
);

const Queue: React.FC = () => (
  <div>
    <h1 className="text-2xl font-bold mb-6">Queue Status</h1>
    <p className="text-gray-500">Real-time queue monitoring</p>
  </div>
);

const Analytics: React.FC = () => (
  <div>
    <h1 className="text-2xl font-bold mb-6">Analytics</h1>
    <p className="text-gray-500">Detailed analytics and reports</p>
  </div>
);

const Settings: React.FC = () => (
  <div>
    <h1 className="text-2xl font-bold mb-6">Settings</h1>
    <p className="text-gray-500">System configuration</p>
  </div>
);

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router>
        <Layout>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/campaigns" element={<Campaigns />} />
            <Route path="/campaigns/:id" element={<CampaignDetail />} />
            <Route path="/smtp" element={<SMTP />} />
            <Route path="/queue" element={<Queue />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </Layout>
      </Router>
      <Toaster position="top-right" />
    </QueryClientProvider>
  );
}

export default App;
