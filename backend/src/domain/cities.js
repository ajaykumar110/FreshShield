/** Coordinates for common Indian produce hubs, used to simulate GPS routes. */
const CITY_COORDS = {
  hyderabad:  { lat: 17.3850, lng: 78.4867 },
  bangalore:  { lat: 12.9716, lng: 77.5946 },
  bengaluru:  { lat: 12.9716, lng: 77.5946 },
  chennai:    { lat: 13.0827, lng: 80.2707 },
  mumbai:     { lat: 19.0760, lng: 72.8777 },
  pune:       { lat: 18.5204, lng: 73.8567 },
  delhi:      { lat: 28.6139, lng: 77.2090 },
  kolkata:    { lat: 22.5726, lng: 88.3639 },
  vijayawada: { lat: 16.5062, lng: 80.6480 },
  visakhapatnam: { lat: 17.6868, lng: 83.2185 },
  warangal:   { lat: 17.9689, lng: 79.5941 },
  nagpur:     { lat: 21.1458, lng: 79.0882 },
  kochi:      { lat: 9.9312,  lng: 76.2673 },
  coimbatore: { lat: 11.0168, lng: 76.9558 },
  nashik:     { lat: 19.9975, lng: 73.7898 },
  anantapur:  { lat: 14.6819, lng: 77.6006 }
};

function lookupCity(name) {
  if (!name) return null;
  return CITY_COORDS[String(name).trim().toLowerCase()] || null;
}

module.exports = { CITY_COORDS, lookupCity };
