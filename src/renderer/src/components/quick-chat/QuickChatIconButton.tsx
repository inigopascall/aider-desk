import type { ReactNode } from 'react';

import { Tooltip } from '@/components/ui/Tooltip';

type Props = { label: string; icon: ReactNode; disabled?: boolean; onClick: () => void };

export const QuickChatIconButton = ({ label, icon, disabled, onClick }: Props) => (
  <Tooltip content={label}>
    <span>
      <button className="rounded p-1 hover:bg-bg-tertiary disabled:opacity-40" type="button" aria-label={label} disabled={disabled} onClick={onClick}>
        {icon}
      </button>
    </span>
  </Tooltip>
);
