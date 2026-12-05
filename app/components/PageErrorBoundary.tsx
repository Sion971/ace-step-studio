// The page area's safety net. A page loaded on demand that cannot load (the server restarting, a file of an old build still
// missing after the automatic reload of utils/staleChunk.ts) or that throws while drawing used to unmount the whole
// interface: a blank screen. Here only the page area shows a message and a reload button; the menu and the player stay.
// `resetKey` (the page shown) clears the message when the user goes to another page.
import React from 'react';
import { useI18n } from '../context/I18nContext';
import type { TranslationKey } from '../i18n/translations';

const PageLoadFailed: React.FC<{ titleKey: TranslationKey; bodyKey: TranslationKey }> = ({ titleKey, bodyKey }) => {
  const { t } = useI18n();
  return (
    <div role="alert" className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="font-semibold text-zinc-900 dark:text-white">{t(titleKey)}</p>
      <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-md">{t(bodyKey)}</p>
      <button
        onClick={() => window.location.reload()}
        className="px-4 py-2 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black text-sm font-medium hover:opacity-90"
      >
        {t('reloadPage')}
      </button>
    </div>
  );
};

interface Props {
  resetKey: string;
  children: React.ReactNode;
  /** The message's words, where what failed is not a page (the MIDI piano roll in the stem window). */
  titleKey?: TranslationKey;
  bodyKey?: TranslationKey;
}
interface State { failed: boolean; key: string }

export class PageErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    // Another page asked: start again without the message.
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }

  componentDidCatch(error: unknown) {
    console.error('[Page] could not be shown:', error);
  }

  render() {
    const { titleKey = 'pageLoadFailedTitle', bodyKey = 'pageLoadFailedBody' } = this.props;
    return this.state.failed ? <PageLoadFailed titleKey={titleKey} bodyKey={bodyKey} /> : this.props.children;
  }
}
