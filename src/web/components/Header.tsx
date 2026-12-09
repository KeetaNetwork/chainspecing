import React, { useState } from 'react';

interface HeaderProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

const NAV_ITEMS = [
  { path: '/', label: 'Leaderboard' },
  { path: '/compare', label: 'Compare' },
  { path: '/submit', label: 'Submit Chain' },
  { path: '/terms', label: 'Terms' },
];

export function Header({ currentPath, onNavigate }: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    e.preventDefault();
    setMenuOpen(false);
    onNavigate(path);
  };

  return (
    <header className="site-header">
      <div className="container site-header-inner">
        <div className="header-bar">
          <a href="/" className="brand" onClick={(e) => handleClick(e, '/')}>
            <span>chainspecing.xyz</span>
          </a>

          <button
            type="button"
            className="mobile-menu-btn"
            aria-label="Toggle navigation menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            {menuOpen ? (
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M5 5L15 15M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M3.5 5.5H16.5M3.5 10H16.5M3.5 14.5H16.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            )}
          </button>
        </div>

        <nav className={`nav-links${menuOpen ? ' open' : ''}`} aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const isActive =
              item.path === '/'
                ? currentPath === '/' || currentPath.startsWith('/chain/')
                : currentPath.startsWith(item.path);
            return (
              <a
                key={item.path}
                href={item.path}
                className={`nav-link${isActive ? ' active' : ''}`}
                onClick={(e) => handleClick(e, item.path)}
              >
                {item.label}
              </a>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
