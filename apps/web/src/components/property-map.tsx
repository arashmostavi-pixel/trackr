"use client";

import { useEffect, useRef, useState } from "react";
import { cssColor } from "@/lib/css-color";
import { whenIdle } from "@/lib/idle";

export interface MapPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** Drawn with a dashed outline: the pin stands at the city centre, not at the building. */
  approximate: boolean;
  state: "good" | "warn" | "bad" | "none";
  /** Short lines for the card that opens on a click: "Occupancy 92%", "Rent 1.2 M €". */
  lines: string[];
  href?: string;
  photo?: string;
}

export interface MapLabels {
  open: string;
  approximate: string;
  failed: string;
  outlineOnly: string;
  mapOf: string;
}

interface Props {
  points: MapPoint[];
  height: number;
  /** Style URL of the street map, or null to draw only the county outlines served by this app. */
  streets: string | null;
  labels: MapLabels;
  /** Edit mode: a click on the map moves the single pin and writes "lat, lng" into the form field with this name. */
  pickField?: string;
}

// The slice of MapLibre this component uses; the library is loaded from /vendor at run time.
type LngLat = [number, number];
interface MlMap {
  on(ev: string, fn: (e: { lngLat: { lat: number; lng: number }; error?: unknown }) => void): void;
  once(ev: string, fn: () => void): void;
  setStyle(style: unknown): void;
  fitBounds(b: [LngLat, LngLat], o: { padding: number; maxZoom: number; duration: number }): void;
  addControl(c: unknown, pos?: string): void;
  remove(): void;
  resize(): void;
  getCanvas(): HTMLCanvasElement;
}
interface MlMarker { setLngLat(p: LngLat): MlMarker; addTo(m: MlMap): MlMarker; setPopup(p: unknown): MlMarker; remove(): void }
interface Ml {
  Map: new (o: Record<string, unknown>) => MlMap;
  Marker: new (o: { element: HTMLElement; anchor?: string }) => MlMarker;
  Popup: new (o: Record<string, unknown>) => { setDOMContent(n: Node): unknown };
  NavigationControl: new (o: Record<string, unknown>) => unknown;
  AttributionControl: new (o: Record<string, unknown>) => unknown;
}

let loading: Promise<Ml> | null = null;
function loadLibrary(): Promise<Ml> {
  const w = window as unknown as { maplibregl?: Ml };
  if (w.maplibregl) return Promise.resolve(w.maplibregl);
  loading ??= new Promise<Ml>((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/vendor/maplibre/maplibre-gl.css";
    document.head.append(css);
    const js = document.createElement("script");
    js.src = "/vendor/maplibre/maplibre-gl.js";
    js.onload = () => (w.maplibregl ? resolve(w.maplibregl) : reject(new Error("map library missing")));
    js.onerror = () => reject(new Error("map library failed to load"));
    document.head.append(js);
  });
  return loading;
}

const token = (name: string, fallback: string) => cssColor(name, fallback);

/** A map with no outside requests: the county outlines of Romania, drawn in the sheet's ink. */
function outlineStyle() {
  return {
    version: 8,
    sources: { counties: { type: "geojson", data: "/geo/ro-counties.geojson", attribution: "geoBoundaries · World Bank, CC BY 4.0" } },
    layers: [
      { id: "ground", type: "background", paint: { "background-color": token("--panel-2", "#f3f5f8") } },
      { id: "land", type: "fill", source: "counties", paint: { "fill-color": token("--panel", "#ffffff") } },
      { id: "borders", type: "line", source: "counties", paint: { "line-color": token("--line-3", "#9da3ae"), "line-width": 0.8 } },
    ],
  };
}

function card(p: MapPoint, labels: MapLabels): HTMLElement {
  const el = document.createElement("div");
  el.className = "map-card";
  if (p.photo) {
    const img = document.createElement("img");
    img.src = p.photo;
    img.alt = "";
    el.append(img);
  }
  const name = document.createElement("b");
  name.textContent = p.name;
  el.append(name);
  for (const line of p.approximate ? [...p.lines, labels.approximate] : p.lines) {
    const row = document.createElement("span");
    row.textContent = line;
    el.append(row);
  }
  if (p.href) {
    const a = document.createElement("a");
    a.href = p.href;
    a.className = "link";
    a.textContent = labels.open;
    el.append(a);
  }
  return el;
}

function pin(p: MapPoint): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = `map-pin ${p.state}${p.approximate ? " approx" : ""}`;
  el.setAttribute("aria-label", p.name);
  return el;
}

export function PropertyMap({ points, height, streets, labels, pickField }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<"" | "failed" | "outline">("");
  const key = JSON.stringify(points);

  useEffect(() => {
    let map: MlMap | null = null;
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pts: MapPoint[] = JSON.parse(key);
    // The map library is large; it is fetched and started once the page has painted and the
    // browser is idle, so it never freezes the loading animation.
    let cancelStart = () => {};
    new Promise<void>((resolve) => { cancelStart = whenIdle(resolve); })
      .then(() => (dead ? Promise.reject(new Error("unmounted")) : loadLibrary()))
      .then((ml) => {
        if (dead || !box.current) return;
        let loaded = false;
        let fellBack = !streets;
        const fallBack = () => {
          if (fellBack || loaded || dead || !map) return;
          fellBack = true;
          setNote("outline");
          map.setStyle(outlineStyle());
        };
        map = new ml.Map({
          container: box.current,
          style: streets ?? outlineStyle(),
          center: pts[0] ? [pts[0].lng, pts[0].lat] : [25, 45.9],
          zoom: pts.length === 1 ? (pts[0]!.approximate ? 10 : 14) : 5.6,
          attributionControl: false,
          cooperativeGestures: !pickField,
          dragRotate: false,
          pitchWithRotate: false,
        });
        map.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
        map.addControl(new ml.AttributionControl({ compact: true }), "bottom-right");
        map.on("error", () => fallBack());
        map.once("load", () => {
          loaded = true;
          box.current?.setAttribute("data-ready", fellBack ? "outline" : "streets");
        });
        // A street map that has not arrived in a few seconds (offline, blocked) gives way to the outlines.
        if (streets) timer = setTimeout(fallBack, 7000);

        if (pts.length > 1) {
          const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
          map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 48, maxZoom: 14, duration: 0 });
        }
        const markers = pts.map((p) => {
          const marker = new ml.Marker({ element: pin(p), anchor: "center" }).setLngLat([p.lng, p.lat]).addTo(map!);
          if (!pickField) marker.setPopup(new ml.Popup({ offset: 14, closeButton: false, maxWidth: "240px" }).setDOMContent(card(p, labels)));
          return marker;
        });
        if (pickField) {
          let picked = markers[0] ?? null;
          map.getCanvas().style.cursor = "crosshair";
          map.on("click", (e) => {
            const lat = Math.round(e.lngLat.lat * 1e6) / 1e6, lng = Math.round(e.lngLat.lng * 1e6) / 1e6;
            picked?.remove();
            picked = new ml.Marker({ element: pin({ id: "pick", name: "", lat, lng, approximate: false, state: "none", lines: [] }), anchor: "center" }).setLngLat([lng, lat]).addTo(map!);
            const field = document.querySelector<HTMLInputElement>(`input[name="${pickField}"]`);
            if (field) field.value = `${lat}, ${lng}`;
          });
        }
      })
      .catch(() => !dead && setNote("failed"));
    return () => {
      dead = true;
      cancelStart();
      if (timer) clearTimeout(timer);
      map?.remove();
    };
  }, [key, streets, pickField, labels]);

  return (
    <div className="map-wrap">
      <div ref={box} className="map" style={{ height }} role="application" aria-label={labels.mapOf} />
      {note && <p className="muted small map-note">{note === "failed" ? labels.failed : labels.outlineOnly}</p>}
    </div>
  );
}
