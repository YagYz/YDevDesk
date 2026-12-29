import { tActive } from "../i18n/index.ts";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { formatError } from "../lib/errors";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

import { LAYOUT_KEY } from "../lib/layout";

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("YDevDesk ErrorBoundary:", error, info);
  }

  private handleRetry = () => {
    this.setState({ error: null });
  };

  private handleResetLayoutAndReload = () => {
    try {
      localStorage.removeItem(LAYOUT_KEY);
    } catch {
      // ignore storage errors before reload
    }
    window.location.reload();
  };

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    return (
      <div className="h-screen w-screen flex items-center justify-center p-6 bg-[var(--bg)] text-[var(--txt-main)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl space-y-4">
          <div className="space-y-1">
            <h1 className="text-sm font-semibold text-[var(--txt-main)]">
              {tActive("crash.title")}
            </h1>
            <p className="text-xs text-[var(--txt-muted)]">
              {tActive("crash.body")}
            </p>
          </div>

          <div className="rounded-lg border border-[var(--err)]/30 bg-[var(--err)]/10 p-3 text-xs text-[var(--err)] space-y-2">
            <div>{formatError(error).message}</div>
            <details className="text-[11px] text-[var(--txt-muted)]">
              <summary className="cursor-pointer hover:text-[var(--txt-main)] select-none">{tActive("common.techDetail")}</summary>
              <pre className="mt-1.5 font-mono overflow-auto max-h-36 whitespace-pre-wrap break-words select-text text-[var(--txt-dim)]">
                {error.message || String(error)}
              </pre>
            </details>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleResetLayoutAndReload}
              className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] text-xs text-[var(--txt-muted)] hover:text-[var(--txt-main)] hover:border-[var(--accent)] transition-colors cursor-pointer"
            >
              {tActive("crash.reset")}
            </button>
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-3 py-1.5 rounded-lg bg-[var(--accent)] text-xs font-medium text-black hover:opacity-90 transition-opacity cursor-pointer"
            >
              {tActive("crash.retry")}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
