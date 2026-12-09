import React from 'react';
import { SELF_REPORTED_DISCLAIMER } from '../../shared/disclaimer';

interface DisclaimerBannerProps {
  onNavigate: (path: string) => void;
}

export function DisclaimerBanner({ onNavigate }: DisclaimerBannerProps) {
  return (
    <div className="disclaimer-strip" role="note">
      <div>
        <strong>Self-Reported Stats Disclaimer:</strong> {SELF_REPORTED_DISCLAIMER}{' '}
        We reserve the right to request proof of any published stats and to remove any listing at any time for any reason.
      </div>
      <a
        href="/terms"
        style={{ whiteSpace: 'nowrap', fontWeight: 500 }}
        onClick={(e) => {
          e.preventDefault();
          onNavigate('/terms');
        }}
      >
        Read Terms →
      </a>
    </div>
  );
}
