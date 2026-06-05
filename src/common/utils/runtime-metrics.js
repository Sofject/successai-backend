const MAX_SERIES_PER_METRIC = 500;

const counters = new Map();
const gauges = new Map();
const histograms = new Map();

function normalizeLabels(labels = {}) {
  const entries = Object.entries(labels)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => [key, String(value)])
    .sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries);
}

function getSeriesKey(labels = {}) {
  const normalized = normalizeLabels(labels);
  return JSON.stringify(normalized);
}

function upsertSeries(metricMap, metricName, seriesKey, initialValueFactory) {
  if (!metricMap.has(metricName)) {
    metricMap.set(metricName, new Map());
  }
  const seriesMap = metricMap.get(metricName);
  if (!seriesMap.has(seriesKey)) {
    if (seriesMap.size >= MAX_SERIES_PER_METRIC) {
      return null;
    }
    seriesMap.set(seriesKey, initialValueFactory());
  }
  return seriesMap.get(seriesKey);
}

export function incrementCounter(metricName, value = 1, labels = {}) {
  const seriesKey = getSeriesKey(labels);
  const counter = upsertSeries(counters, metricName, seriesKey, () => ({
    labels: normalizeLabels(labels),
    value: 0,
  }));
  if (!counter) return;
  counter.value += Number(value || 0);
}

export function setGauge(metricName, value, labels = {}) {
  const seriesKey = getSeriesKey(labels);
  const gauge = upsertSeries(gauges, metricName, seriesKey, () => ({
    labels: normalizeLabels(labels),
    value: 0,
  }));
  if (!gauge) return;
  gauge.value = Number(value || 0);
}

export function observeHistogram(metricName, value, labels = {}) {
  const numericValue = Number(value || 0);
  const seriesKey = getSeriesKey(labels);
  const histogram = upsertSeries(histograms, metricName, seriesKey, () => ({
    labels: normalizeLabels(labels),
    count: 0,
    sum: 0,
    min: Number.POSITIVE_INFINITY,
    max: Number.NEGATIVE_INFINITY,
    last: 0,
  }));
  if (!histogram) return;
  histogram.count += 1;
  histogram.sum += numericValue;
  histogram.min = Math.min(histogram.min, numericValue);
  histogram.max = Math.max(histogram.max, numericValue);
  histogram.last = numericValue;
}

function serializeMetricMap(metricMap, type) {
  const output = {};
  for (const [metricName, seriesMap] of metricMap.entries()) {
    output[metricName] = Array.from(seriesMap.values()).map((series) => {
      if (type === "histogram") {
        return {
          labels: series.labels,
          count: series.count,
          sum: Number(series.sum.toFixed(4)),
          avg: series.count > 0 ? Number((series.sum / series.count).toFixed(4)) : 0,
          min: Number.isFinite(series.min) ? series.min : 0,
          max: Number.isFinite(series.max) ? series.max : 0,
          last: series.last,
        };
      }
      return {
        labels: series.labels,
        value: Number(series.value.toFixed ? series.value.toFixed(4) : series.value),
      };
    });
  }
  return output;
}

export function getRuntimeMetricsSnapshot() {
  return {
    counters: serializeMetricMap(counters, "counter"),
    gauges: serializeMetricMap(gauges, "gauge"),
    histograms: serializeMetricMap(histograms, "histogram"),
    timestamp: new Date().toISOString(),
  };
}
