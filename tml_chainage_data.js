/* Direct-file fallback for browsers that block fetch() from file:// URLs.
   tml_chainage.json remains the canonical static data snapshot. */
(function (root) {
  const data = {
    "metadata":{"title":"TML OHL Tripping Chainage Calculator","maxAcceptableRangeKm":1.5,"boundaryToleranceKm":1e-9,"sensorCount":32,"groupCount":16},
    "sensors":[
      {"id":"WKF402","rangeId":1,"track":"DT","chainage":81.292,"cableLength":7.8},{"id":"CIO402","rangeId":1,"track":"DT","chainage":88.218,"cableLength":8.51},{"id":"WKF401","rangeId":1,"track":"UT","chainage":81.311,"cableLength":7.8},{"id":"CIO401","rangeId":1,"track":"UT","chainage":88.231,"cableLength":8.51},
      {"id":"CIO404","rangeId":2,"track":"DT","chainage":89.04,"cableLength":5.69},{"id":"TWF402","rangeId":2,"track":"DT","chainage":91.902,"cableLength":0},{"id":"CIO403","rangeId":2,"track":"UT","chainage":89.051,"cableLength":5.69},{"id":"TWF401","rangeId":2,"track":"UT","chainage":91.911,"cableLength":0},
      {"id":"TWF404","rangeId":3,"track":"DT","chainage":93.83,"cableLength":0},{"id":"HMF404","rangeId":3,"track":"DT","chainage":99.1,"cableLength":10.74},{"id":"TWF403","rangeId":3,"track":"UT","chainage":93.849,"cableLength":0},{"id":"HMF403","rangeId":3,"track":"UT","chainage":99.088,"cableLength":10.74},
      {"id":"HMF406","rangeId":4,"track":"DT","chainage":102.23,"cableLength":5.64},{"id":"YMV402","rangeId":4,"track":"DT","chainage":106.645,"cableLength":5.17},{"id":"HMF405","rangeId":4,"track":"UT","chainage":102.2,"cableLength":5.64},{"id":"YMV401","rangeId":4,"track":"UT","chainage":106.695,"cableLength":5.63},
      {"id":"YMV404","rangeId":5,"track":"DT","chainage":106.655,"cableLength":5.69},{"id":"KWF402","rangeId":5,"track":"DT","chainage":112.343,"cableLength":5.7},{"id":"YMV403","rangeId":5,"track":"UT","chainage":106.705,"cableLength":5.64},{"id":"KWF401","rangeId":5,"track":"UT","chainage":112.339,"cableLength":5.6},
      {"id":"KWF404","rangeId":6,"track":"DT","chainage":112.35,"cableLength":8.6},{"id":"HP402","rangeId":6,"track":"DT","chainage":121.171,"cableLength":8.8},{"id":"KWF403","rangeId":6,"track":"UT","chainage":112.345,"cableLength":8},{"id":"HP401","rangeId":6,"track":"UT","chainage":120.332,"cableLength":8},
      {"id":"HP404","rangeId":7,"track":"DT","chainage":121.234,"cableLength":8.4},{"id":"TIS402","rangeId":7,"track":"DT","chainage":129.597,"cableLength":7.1},{"id":"HP403","rangeId":7,"track":"UT","chainage":121.264,"cableLength":8.4},{"id":"TIS401","rangeId":7,"track":"UT","chainage":129.601,"cableLength":8.4},
      {"id":"TIS404","rangeId":8,"track":"DT","chainage":130.116,"cableLength":7.6},{"id":"TUM402","rangeId":8,"track":"DT","chainage":137.726,"cableLength":7.6},{"id":"TIS403","rangeId":8,"track":"UT","chainage":130.112,"cableLength":7.6},{"id":"TUM401","rangeId":8,"track":"UT","chainage":137.727,"cableLength":7.6}
    ],
    "ranges":[
      {"id":1,"name":"WKF ↔ CIO TSC","track":"DT","lowerBoundary":81.183,"upperBoundary":89.027,"sensorIds":["WKF402","CIO402"]},{"id":1,"name":"WKF ↔ CIO TSC","track":"UT","lowerBoundary":81.202,"upperBoundary":89.038,"sensorIds":["WKF401","CIO401"]},
      {"id":2,"name":"CIO TSC ↔ TWF","track":"DT","lowerBoundary":89.027,"upperBoundary":93.82,"sensorIds":["CIO404","TWF402"]},{"id":2,"name":"CIO TSC ↔ TWF","track":"UT","lowerBoundary":89.038,"upperBoundary":93.839,"sensorIds":["CIO403","TWF401"]},
      {"id":3,"name":"TWF ↔ HMF","track":"DT","lowerBoundary":93.82,"upperBoundary":99.117,"sensorIds":["TWF404","HMF404"]},{"id":3,"name":"TWF ↔ HMF","track":"UT","lowerBoundary":93.839,"upperBoundary":99.105,"sensorIds":["TWF403","HMF403"]},
      {"id":4,"name":"HMF ↔ YMV TSC","track":"DT","lowerBoundary":99.117,"upperBoundary":106.65,"sensorIds":["HMF406","YMV402"]},{"id":4,"name":"HMF ↔ YMV TSC","track":"UT","lowerBoundary":99.105,"upperBoundary":106.7,"sensorIds":["HMF405","YMV401"]},
      {"id":5,"name":"YMV TSC ↔ KFF","track":"DT","lowerBoundary":106.65,"upperBoundary":112.343,"sensorIds":["YMV404","KWF402"]},{"id":5,"name":"YMV TSC ↔ KFF","track":"UT","lowerBoundary":106.7,"upperBoundary":112.339,"sensorIds":["YMV403","KWF401"]},
      {"id":6,"name":"KFF ↔ HP TSC","track":"DT","lowerBoundary":112.343,"upperBoundary":121.208,"sensorIds":["KWF404","HP402"]},{"id":6,"name":"KFF ↔ HP TSC","track":"UT","lowerBoundary":112.339,"upperBoundary":120.352,"sensorIds":["KWF403","HP401"]},
      {"id":7,"name":"HP TSC ↔ TSF","track":"DT","lowerBoundary":121.208,"upperBoundary":129.636,"sensorIds":["HP404","TIS402"]},{"id":7,"name":"HP TSC ↔ TSF","track":"UT","lowerBoundary":120.352,"upperBoundary":129.641,"sensorIds":["HP403","TIS401"]},
      {"id":8,"name":"TSF ↔ TUM TSC","track":"DT","lowerBoundary":129.636,"upperBoundary":137.757,"sensorIds":["TIS404","TUM402"]},{"id":8,"name":"TSF ↔ TUM TSC","track":"UT","lowerBoundary":129.641,"upperBoundary":137.758,"sensorIds":["TIS403","TUM401"]}
    ]
  };

  root.TML_CHAINAGE_DATA = data;
  if (typeof module !== "undefined" && module.exports) module.exports = data;
})(typeof globalThis !== "undefined" ? globalThis : this);
