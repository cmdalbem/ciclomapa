import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { HiOutlineX } from 'react-icons/hi';

// Max peek height in px, then the expanded sheet as a fraction of the screen.
// Shorter popups shrink the peek to their content, so the sheet does not sit half empty.
export const POPUP_SHEET_PEEK_PX = 380;
const EXPANDED_SNAP = 0.92;

let snapshot = { active: null, html: '', openSeq: 0 };
let sheetElement = null;
const listeners = new Set();

function setSnapshot(next) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

export const popupSheet = {
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot() {
    return snapshot;
  },
  setElement(el) {
    sheetElement = el;
  },
  close() {
    snapshot.active?.remove();
  },
};

/**
 * Stands in for mapboxgl.Popup on mobile. The popup code calls the same methods
 * (setHTML, addTo, remove, on('close'), ...), and the content shows in the drawer.
 */
export class MobilePopup {
  constructor() {
    this.html = '';
    this.handlers = {};
    this.map = null;
    // Like closeOnClick on a Mapbox popup: a tap on the map closes it.
    // Feature clicks call preventDefault, so tapping another place swaps the sheet instead of closing it.
    this.onMapClick = (event) => {
      if (event?.originalEvent?.defaultPrevented) return;
      this.remove();
    };
    this.listening = false;
  }

  setLngLat() {
    return this;
  }

  setHTML(html) {
    this.html = html;
    if (snapshot.active === this) {
      setSnapshot({ active: this, html, openSeq: snapshot.openSeq });
    }
    return this;
  }

  addTo(map) {
    if (snapshot.active && snapshot.active !== this) snapshot.active.remove();
    if (!this.listening) {
      this.map = map;
      map.on('click', this.onMapClick);
      this.listening = true;
    }
    // Same popup instance is reused for the next POI, so bump a counter the sheet
    // can watch. Popup identity alone would not reset the snap or the scroll.
    setSnapshot({ active: this, html: this.html, openSeq: snapshot.openSeq + 1 });
    return this;
  }

  remove() {
    if (snapshot.active !== this) return this;
    if (this.listening) {
      this.map?.off('click', this.onMapClick);
      this.listening = false;
    }
    // Keep the html so the sheet still has content while it slides away.
    setSnapshot({ active: null, html: snapshot.html, openSeq: snapshot.openSeq });
    this.emit('close');
    return this;
  }

  isOpen() {
    return snapshot.active === this;
  }

  getElement() {
    return snapshot.active === this ? sheetElement : null;
  }

  on(event, fn) {
    this.handlers[event] = [...(this.handlers[event] ?? []), fn];
    return this;
  }

  off(event, fn) {
    this.handlers[event] = (this.handlers[event] ?? []).filter((f) => f !== fn);
    return this;
  }

  emit(event) {
    (this.handlers[event] ?? []).forEach((fn) => fn({ type: event, target: this }));
  }

  // The tint classes only exist on desktop popups. The drawer keeps its own colors.
  addClassName() {}

  removeClassName() {}
}

export default function MobilePopupSheet() {
  const { active, html, openSeq } = useSyncExternalStore(
    popupSheet.subscribe,
    popupSheet.getSnapshot
  );
  const [peekPx, setPeekPx] = useState(POPUP_SHEET_PEEK_PX);
  const [canExpand, setCanExpand] = useState(true);
  const peekSnap = `${peekPx}px`;
  const snapPoints = canExpand ? [peekSnap, EXPANDED_SNAP] : [peekSnap];
  const [snap, setSnap] = useState(peekSnap);
  const [snapOwner, setSnapOwner] = useState(openSeq);
  const scrollRef = useRef(null);
  // The drawer mounts a tick after it opens, so the sheet node has to be state.
  // A ref would still be empty when the first layout pass tries to measure.
  const [sheetNode, setSheetNode] = useState(null);
  const attachSheet = useCallback((node) => {
    setSheetNode(node);
  }, []);
  // Address text is filled in after the popup opens, without a new html string.
  const [measureTick, setMeasureTick] = useState(0);
  const expanded = snap === EXPANDED_SNAP;

  // Reset during render so a newly opened place starts from the peek, not the last height.
  if (openSeq !== snapOwner) {
    setSnapOwner(openSeq);
    setPeekPx(POPUP_SHEET_PEEK_PX);
    setCanExpand(true);
    setSnap(`${POPUP_SHEET_PEEK_PX}px`);
  }

  useLayoutEffect(() => {
    const sheet = sheetNode;
    if (!active || !sheet) return;

    const scroll = sheet.querySelector('.popup-sheet-scroll');
    const content = sheet.querySelector('.mapboxgl-popup-content');
    if (!scroll || !content) return;

    const contentStyle = getComputedStyle(content);
    // The popup body is stretched to fill the sheet, so scrollHeight is the sheet,
    // not the content. Add up the real blocks instead.
    let contentBox =
      (parseFloat(contentStyle.paddingTop) || 0) + (parseFloat(contentStyle.paddingBottom) || 0);
    for (const child of content.children) {
      const childStyle = getComputedStyle(child);
      contentBox +=
        child.getBoundingClientRect().height +
        (parseFloat(childStyle.marginTop) || 0) +
        (parseFloat(childStyle.marginBottom) || 0);
    }
    const safeBottom = parseFloat(getComputedStyle(scroll).paddingBottom) || 0;
    const fittedPx = Math.ceil(contentBox + safeBottom);
    // Scroll is only needed when the content itself is taller than the max peek.
    const nextCanExpand = fittedPx > POPUP_SHEET_PEEK_PX;
    const peekForFit = nextCanExpand
      ? POPUP_SHEET_PEEK_PX
      : Math.min(POPUP_SHEET_PEEK_PX, fittedPx);
    const nextSnap = `${peekForFit}px`;

    setPeekPx(peekForFit);
    setCanExpand(nextCanExpand);
    setSnap((current) => (current === EXPANDED_SNAP && nextCanExpand ? EXPANDED_SNAP : nextSnap));
  }, [active, html, openSeq, canExpand, sheetNode, measureTick]);

  useEffect(() => {
    const content = sheetNode?.querySelector('.mapboxgl-popup-content');
    if (!active || !content || typeof ResizeObserver !== 'function') return undefined;

    // The reverse-geocoded address replaces a placeholder in place. Watch the blocks
    // so a second address line grows the sheet instead of clipping the buttons.
    const observer = new ResizeObserver(() => {
      setMeasureTick((tick) => tick + 1);
    });
    for (const child of content.children) observer.observe(child);
    return () => observer.disconnect();
  }, [active, html, sheetNode]);

  useEffect(() => {
    // Peek stays pinned to the top. Inner scrolling only starts once the sheet is open.
    if (!expanded && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [expanded, openSeq, html]);

  return (
    <Drawer.Root
      open={Boolean(active)}
      onOpenChange={(open) => {
        if (!open) popupSheet.close();
      }}
      modal={false}
      disablePointerDismissal
      snapPoints={snapPoints}
      snapPoint={snap}
      onSnapPointChange={(next) => {
        setSnap(next ?? peekSnap);
      }}
    >
      <Drawer.Portal>
        <Drawer.Viewport className="popup-sheet-viewport">
          <Drawer.Popup
            ref={attachSheet}
            className={`popup-big popup-sheet-root${expanded ? ' popup-sheet-root--expanded' : ''}`}
            initialFocus={false}
            finalFocus={false}
          >
            <Drawer.Title className="sr-only">Detalhes do local</Drawer.Title>
            <Drawer.Description className="sr-only">
              Informações do mapa para este local.
            </Drawer.Description>
            {canExpand ? <div className="popup-sheet-handle" aria-hidden /> : null}
            <Drawer.Content className="popup-sheet-scroll" ref={scrollRef}>
              <div
                className="mapboxgl-popup-content"
                ref={popupSheet.setElement}
                dangerouslySetInnerHTML={{ __html: html }}
              />
            </Drawer.Content>
            <Drawer.Close aria-label="Fechar" className="absolute right-2 top-2 p-2 opacity-70">
              <HiOutlineX aria-hidden />
            </Drawer.Close>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
