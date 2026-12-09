import React, { useCallback, useEffect, useState } from 'react';
import type { ChainSummary } from '../shared/types';
import { Header } from './components/Header';
import { ChainDetailPage } from './pages/ChainDetailPage';
import { ComparePage } from './pages/ComparePage';
import { LeaderboardPage } from './pages/LeaderboardPage';
import { SubmitPage } from './pages/SubmitPage';
import { TermsPage } from './pages/TermsPage';

export function App() {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');
  const [chains, setChains] = useState<ChainSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const navigate = useCallback((nextPath: string) => {
    if (nextPath !== window.location.pathname) {
      window.history.pushState({}, '', nextPath);
    }
    setPath(nextPath);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const fetchChains = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/chains');
      if (res.ok) {
        const data = (await res.json()) as { chains?: ChainSummary[] };
        setChains(data.chains ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchChains();
    const timer = window.setInterval(() => {
      if (!document.hidden) fetchChains();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [fetchChains]);

  const chainMatch = path.match(/^\/chain\/([a-z0-9-]+)$/);

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Header currentPath={path} onNavigate={navigate} />

      <div style={{ flex: 1 }}>
        {chainMatch ? (
          <ChainDetailPage slug={chainMatch[1]} chains={chains} onNavigate={navigate} />
        ) : path.startsWith('/compare') ? (
          <ComparePage chains={chains} onNavigate={navigate} />
        ) : path.startsWith('/submit') ? (
          <SubmitPage onNavigate={navigate} />
        ) : path.startsWith('/terms') ? (
          <TermsPage />
        ) : (
          <LeaderboardPage chains={chains} loading={loading} onNavigate={navigate} />
        )}
      </div>

      <footer className="site-footer">
        <div className="container">
          <div className="site-footer-inner">
            <div>
              <strong style={{ color: 'var(--text-primary)' }}>chainspecing.xyz</strong> · Open-source blockchain
              performance tracker.
            </div>
            <div style={{ display: 'flex', gap: 16 }}>
              <a
                href="/submit"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/submit');
                }}
              >
                Submit PR
              </a>
              <a
                href="/terms"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/terms');
                }}
              >
                Terms &amp; Disclaimer
              </a>
              <a href="/api/v1/chains" target="_blank" rel="noreferrer">
                JSON API
              </a>
              <a href="https://github.com/KeetaNetwork/chainspecing" target="_blank" rel="noreferrer">
                GitHub ↗
              </a>
            </div>
          </div>
          <div
            style={{
              marginTop: 12,
              paddingTop: 12,
              borderTop: '1px solid var(--border-light)',
              fontSize: 12,
              color: 'var(--text-caption)',
            }}
          >
            Operated by{' '}
            <a href="https://keeta.com" target="_blank" rel="noreferrer">
              keeta.com
            </a>{' '}
            for the benefit of a healthy, open, and transparent cryptocurrency community.
          </div>
        </div>
      </footer>
    </div>
  );
}
