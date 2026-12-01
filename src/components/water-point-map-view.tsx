"use client";

import dynamic from "next/dynamic";
import type { WaterPointMapItem } from "@/components/water-point-map";

const WaterPointMap = dynamic(
  () => import("@/components/water-point-map").then((module) => module.WaterPointMap),
  { ssr: false, loading: () => <div className="card" style={{ minHeight: 420 }}>Loading map…</div> },
);

export function WaterPointMapView({ points }: { points: WaterPointMapItem[] }) {
  return <WaterPointMap points={points} />;
}
