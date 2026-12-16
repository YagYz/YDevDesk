import { useEffect, useRef } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { terminalManager } from "../lib/terminalManager";
import type { TerminalParams } from "../types";
import { focusAllowed } from "../lib/handoff";

export default function TerminalPanel({ api, params }: IDockviewPanelProps<TerminalParams>) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    const id = api.id;
    terminalManager.attach(id, container, params?.initCmd, params?.cwd);

    // Sürükleyerek ölçeklendirirken her karede fit yapılmaz (xterm reflow + PTY yeniden çizimi kasıyordu):
    // hareket durunca 90ms sonra, uzun sürüklemede en geç 250ms'de bir uyarlanır.
    let settleTimer = 0;
    let maxWaitTimer = 0;
    const doFit = () => {
      window.clearTimeout(settleTimer);
      window.clearTimeout(maxWaitTimer);
      settleTimer = 0;
      maxWaitTimer = 0;
      terminalManager.fit(id);
    };
    const refit = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(doFit, 90);
      if (!maxWaitTimer) maxWaitTimer = window.setTimeout(doFit, 250);
    };
    const ro = new ResizeObserver(refit);
    ro.observe(container);
    window.addEventListener("resize", refit);

    const subs = [
      api.onDidDimensionsChange(refit),
      api.onDidActiveChange((e) => {
        if (e.isActive) {
          refit();
          if (focusAllowed(params?.noFocusAt, Date.now())) terminalManager.focus(id);
        }
      }),
      api.onDidVisibilityChange((e) => {
        if (e.isVisible) refit();
      }),
    ];
    if (api.isActive && focusAllowed(params?.noFocusAt, Date.now())) terminalManager.focus(id);

    return () => {
      window.clearTimeout(settleTimer);
      window.clearTimeout(maxWaitTimer);
      ro.disconnect();
      window.removeEventListener("resize", refit);
      subs.forEach((s) => s.dispose());
      // Terminal örneği bilinçli olarak korunur; yalnızca panel kapanınca dispose edilir.
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  // xterm elemanı fit sonrası piksel boyutu alır; akışta kalırsa sütun daralırken ebeveyni itip boyutlandırmada
  // kendi kendine büyüyüp küçülme döngüsü yaratır. Mutlak konumlu iç kap bu geri beslemeyi keser.
  return (
    <div className="relative h-full w-full min-w-0 overflow-hidden" style={{ contain: "strict" }}>
      <div ref={ref} className="absolute inset-0 overflow-hidden" onMouseDown={() => terminalManager.focus(api.id)} />
    </div>
  );
}
