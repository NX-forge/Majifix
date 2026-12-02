"use client";

import Link from "next/link";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import { useEffect } from "react";
import "leaflet/dist/leaflet.css";

export type WaterPointMapItem = {
  id: string;
  code: string;
  name: string;
  county: string;
  type: string;
  status: string;
  latitude: number;
  longitude: number;
};

function FitWaterPoints({ points }: { points: WaterPointMapItem[] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) {
      map.setView([0.5, 38.0], 6);
      return;
    }
    const bounds = points.map((point) => [point.latitude, point.longitude] as [number, number]);
    map.fitBounds(bounds, { padding: [24, 24], maxZoom: 12 });
  }, [map, points]);
  return null;
}

function statusColor(status: string) {
  if (status === "OPERATIONAL") return "#198754";
  if (status === "PARTIALLY_OPERATIONAL") return "#d28b00";
  if (status === "NON_OPERATIONAL") return "#c63737";
  return "#58677a";
}

export function WaterPointMap({ points }: { points: WaterPointMapItem[] }) {
  return <div style={{ height: "min(70vh, 720px)", minHeight: 420, borderRadius: 6, overflow: "hidden", border: "1px solid var(--line)" }}>
    <MapContainer center={[0.5, 38.0]} zoom={6} scrollWheelZoom className="water-point-map" style={{ height: "100%", width: "100%" }}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitWaterPoints points={points} />
      {points.map((point) => <CircleMarker
        key={point.id}
        center={[point.latitude, point.longitude]}
        radius={7}
        pathOptions={{ color: "#ffffff", weight: 2, fillColor: statusColor(point.status), fillOpacity: 0.9 }}
      >
        <Popup>
          <div style={{ minWidth: 180 }}>
            <strong>{point.name}</strong>
            <div>{point.county} · {point.type.replaceAll("_", " ")}</div>
            <div>Status: {point.status === "UNKNOWN" ? "Not verified" : point.status.replaceAll("_", " ")}</div>
            <div style={{ marginTop: 8, display: "flex", gap: 12 }}>
              <Link href={`/water-points/${point.id}`}>View details</Link>
              <Link href={`/faults/new?waterPointId=${encodeURIComponent(point.id)}`}>Report fault</Link>
            </div>
          </div>
        </Popup>
      </CircleMarker>)}
    </MapContainer>
  </div>;
}
