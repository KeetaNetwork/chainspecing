import React from 'react';

interface HeaderProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

const NAV_ITEMS = [
  { path: '/', label: 'Leaderboard' },
  { path: '/compare', label: 'Compare' },
  { path: '/submit', label: 'Submit Chain (Free)' },
  { path: '/terms', label: 'Terms' },
];

export function Header({ currentPath, onNavigate }: HeaderProps) {
  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <header className="site-header">
      <div className="container site-header-inner">
        <a href="/" className="brand" onClick={(e) => handleClick(e, '/')}>
          <span>chainspecing.xyz</span>
          <span className="brand-tag">FREE · SLH-DSA-128s</span>
        </a>

        <nav className="nav-links" aria-label="Main navigation">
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
