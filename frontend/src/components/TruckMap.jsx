import { MapContainer, TileLayer, Marker, Popup, Polyline, CircleMarker } from 'react-leaflet';
import L from 'leaflet';
import { Badge } from './ui';

// Default marker icons break under bundlers; use colored circle divIcons instead.
const truckIcon = (color) => L.divIcon({
  className: '',
  html: `<div style="width:26px;height:26px;border-radius:50%;background:${color};
    border:3px solid #0d1420;box-shadow:0 0 8px ${color};display:flex;align-items:center;
    justify-content:center;font-size:13px">🚚</div>`,
  iconSize: [26, 26], iconAnchor: [13, 13]
});

const riskColor = (score) =>
  score == null ? '#8ea2bf' : score >= 80 ? '#f87171' : score >= 60 ? '#fb923c' : score >= 40 ? '#fbbf24' : '#34d399';

/**
 * trucks: [{shipmentId, latitude, longitude, riskScore, ...}]
 * track: optional [{lat,lng}] trail for a selected truck
 */
export default function TruckMap({ trucks = [], track = [], onSelect, height = 420 }) {
  const withPos = trucks.filter((t) => t.latitude != null && t.longitude != null);
  const center = withPos.length
    ? [withPos.reduce((s, t) => s + t.latitude, 0) / withPos.length,
       withPos.reduce((s, t) => s + t.longitude, 0) / withPos.length]
    : [17.385, 78.4867];

  return (
    <div className="map-box" style={{ height }}>
      <MapContainer center={center} zoom={6} scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {track.length > 1 && (
          <Polyline positions={track.map((p) => [p.lat, p.lng])} pathOptions={{ color: '#22b8cf', weight: 3, opacity: 0.7 }} />
        )}
        {withPos.map((t) => (
          <Marker
            key={t.shipmentId}
            position={[t.latitude, t.longitude]}
            icon={truckIcon(riskColor(t.riskScore))}
            eventHandlers={onSelect ? { click: () => onSelect(t) } : {}}
          >
            <Popup>
              <div style={{ minWidth: 180 }}>
                <b>{t.vehicleNumber || t.shipmentId}</b><br />
                {t.shipmentId} · {t.foodType}<br />
                {t.source} → {t.destination}<br />
                Speed: {t.speedKmph ?? 0} km/h · {t.progressPct ?? 0}%<br />
                Risk: {t.riskScore ?? '—'} <Badge>{t.riskCategory}</Badge>
              </div>
            </Popup>
          </Marker>
        ))}
        {withPos.map((t) => t.sourceCoords && (
          <CircleMarker key={`s-${t.shipmentId}`} center={[t.sourceCoords.lat, t.sourceCoords.lng]} radius={4} pathOptions={{ color: '#34d399' }} />
        ))}
        {withPos.map((t) => t.destCoords && (
          <CircleMarker key={`d-${t.shipmentId}`} center={[t.destCoords.lat, t.destCoords.lng]} radius={4} pathOptions={{ color: '#f87171' }} />
        ))}
      </MapContainer>
    </div>
  );
}
