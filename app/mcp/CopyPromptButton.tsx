'use client';

import { useState } from 'react';
import { Copy } from 'lucide-react';
import { primaryButtonClassName } from '@/components/uiStyles';
import { cn } from '@/lib/utils';

export default function CopyPromptButton({ text }: { text: string }) {
  const [message, setMessage] = useState('');

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Текст скопирован');
    } catch {
      setMessage('Выделите текст ниже и скопируйте его вручную.');
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <button type="button" className={cn(primaryButtonClassName, 'min-h-11 px-4')} onClick={copyPrompt}>
        <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
        Скопировать текст
      </button>
      <span role="status" className="text-sm">{message}</span>
    </div>
  );
}
