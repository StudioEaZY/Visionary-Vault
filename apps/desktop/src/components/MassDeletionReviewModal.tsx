import React, { useEffect, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes } from '../styles/shared';
import { StudioDialog } from './StudioDialog';

export const MassDeletionReviewModal: React.FC = () => {
  const reviews = useVaultStore((s) => s.deletionReviews);
  const resolveDeletionReview = useVaultStore((s) => s.resolveDeletionReview);
  const [dismissed, setDismissed] = useState<Set<number>>(new Set());
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const review = reviews.find((item) => !dismissed.has(item.id)) ?? null;

  useEffect(() => {
    setConfirmText('');
  }, [review?.id]);

  if (!review) return null;
  const entryCount = review.entries.length;
  const visibleEntries = review.entries.slice(0, 100);
  const canRemove = confirmText.trim() === 'REMOVE' && !busy;

  const dismiss = () => setDismissed((previous) => new Set(previous).add(review.id));
  const resolve = async (resolution: 'restore' | 'remove') => {
    if (resolution === 'remove' && !canRemove) return;
    setBusy(true);
    try {
      const ok = await resolveDeletionReview(
        review.id,
        resolution,
        resolution === 'remove' ? 'REMOVE' : undefined,
      );
      if (ok) setConfirmText('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <StudioDialog
      isOpen
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
      title={`Review ${entryCount} missing file${entryCount === 1 ? '' : 's'}`}
      subtitle="A scan detected this batch of files missing from a monitored folder. Nothing has been deleted from disk or the vault yet."
      width="min(760px, 94vw)"
      footer={
        <>
          <PraxisButton label="Not now" variant="ghost" onClick={dismiss} />
          <PraxisButton
            label={busy ? 'Working...' : 'Keep & Relink Later'}
            variant="secondary"
            isDisabled={busy}
            onClick={() => void resolve('restore')}
          />
          <PraxisButton
            label={busy ? 'Working...' : 'Move to Trash'}
            variant="primary"
            icon={<Trash2 size={13} />}
            isDisabled={!canRemove}
            onClick={() => void resolve('remove')}
          />
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <PraxisSurface variant="elevated" padding="sm">
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              color: praxisVars.textSecondary,
            }}
          >
            <AlertTriangle size={15} color={praxisVars.accentPrimary} />
            <PraxisText size="xs" color="secondary">
              <strong style={{ color: praxisVars.textPrimary }}>Keep &amp; Relink Later</strong>{' '}
              retains these library records so renamed or moved files can be relinked. Move to Trash
              soft-deletes only the library records; original files and monitored folders are never
              touched. You can restore records from Trash later.
            </PraxisText>
          </div>
        </PraxisSurface>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <PraxisBadge label={`${entryCount} missing`} variant="warning" />
          {review.root_id !== null && (
            <PraxisBadge label={`Root #${review.root_id}`} variant="neutral" />
          )}
          <PraxisBadge label={review.reason.replace(/_/g, ' ')} variant="neutral" />
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            maxHeight: 300,
            overflowY: 'auto',
            paddingRight: 4,
          }}
        >
          {visibleEntries.map((entry) => (
            <div
              key={entry.entry_id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '7px 9px',
                borderRadius: 7,
                border: `1px solid ${praxisVars.borderSubtle}`,
                backgroundColor: praxisVars.surfacePanel,
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <PraxisText size="xs" weight="semibold" maxLines={1}>
                  {entry.title || entry.filename || `Entry #${entry.entry_id}`}
                </PraxisText>
                <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                  {entry.original_path || entry.rel_path || entry.filename}
                </PraxisText>
              </div>
              <PraxisText type="code" size="xs" color="secondary" tabularNums>
                {formatBytes(entry.size_bytes)}
              </PraxisText>
            </div>
          ))}
          {entryCount > visibleEntries.length && (
            <PraxisText size="xs" color="secondary">
              +{entryCount - visibleEntries.length} more missing records in this batch.
            </PraxisText>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <PraxisText size="xs" weight="semibold">
            Confirm destructive action
          </PraxisText>
          <PraxisText size="xs" color="secondary">
            Type REMOVE to move these {entryCount} library record{entryCount === 1 ? '' : 's'} to
            Trash.
          </PraxisText>
          <PraxisTextInput
            value={confirmText}
            onChange={setConfirmText}
            placeholder="Type REMOVE"
            ariaLabel="Type REMOVE to move the batch to Trash"
            onEnter={() => void resolve('remove')}
          />
        </div>
      </div>
    </StudioDialog>
  );
};
