/* Tests for node_helper.js: Tempest obs_st + Better Forecast -> Ambient-style payload. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("module");

const HELPER_PATH = path.join(__dirname, "..", "node_helper.js");
const MIN = 60 * 1000;

function makeHelper() {
  const src = fs.readFileSync(HELPER_PATH, "utf8");
  const script = vm.runInThisContext(Module.wrap(src), { filename: HELPER_PATH });
  const fakeModule = { exports: {} };
  const fakeRequire = (request) => {
    if (request === "node_helper") return { create: (obj) => obj };
    if (request === "logger") return { info() {}, log() {}, warn() {}, error() {} };
    return require(request);
  };
  script(fakeModule.exports, fakeRequire, fakeModule, HELPER_PATH, path.dirname(HELPER_PATH));
  const notifications = [];
  const helper = Object.assign({}, fakeModule.exports, {
    name: "MMM-GlassTempest",
    sendSocketNotification: (n, p) => notifications.push({ n, p })
  });
  helper.start();
  helper.config = { token: "t", deviceId: "1", stationId: "2", units: "imperial", forecastDays: 3 };
  const last = (name) => [...notifications].reverse().find((x) => x.n === name);
  return { helper, notifications, last };
}

// obs_st: time lull avg gust dir sample pressure temp RH lux UV solar rain type strikeKm strikes battery interval
function obs(overrides = {}) {
  const o = Object.assign(
    { time: Math.floor(Date.now() / 1000), avg: 4, gust: 7, dir: 270, pressure: 980, tempC: 20, rh: 50, uv: 3, solar: 400, rain: 0, strikeKm: 0, strikes: 0 },
    overrides
  );
  return [o.time, 1, o.avg, o.gust, o.dir, 3, o.pressure, o.tempC, o.rh, 50000, o.uv, o.solar, o.rain, 0, o.strikeKm, o.strikes, 2.6, 1];
}

const restData = (extra = {}) => ({
  current_conditions: Object.assign(
    {
      air_temperature: 68, relative_humidity: 50, wind_avg: 9, wind_direction: 270,
      sea_level_pressure: 1013, station_pressure: 980, pressure_trend: "rising",
      feels_like: 66, uv: 3, solar_radiation: 400, precip_accum_local_day: 0.12,
      conditions: "Partly Cloudy", icon: "partly-cloudy-day"
    },
    extra
  ),
  forecast: {
    daily: [
      { day_start_local: 1795500000, air_temp_high: 70, air_temp_low: 50, conditions: "Sunny", icon: "clear-day", precip_probability: 10, sunrise: 1795520000, sunset: 1795560000 },
      { day_start_local: 1795586400, air_temp_high: 60, air_temp_low: 40, conditions: "Rain", icon: "possibly-rainy-day", precip_probability: 70 }
    ]
  }
});

test("a live observation becomes an Ambient-style payload", () => {
  const { helper, last } = makeHelper();
  helper._onObservation(obs());
  const p = last("TEMPEST_DATA").p.lastData;
  assert.ok(Math.abs(p.tempf - 68) < 0.01);
  assert.equal(p.humidity, 50);
  assert.ok(Math.abs(p.windspeedmph - 4 * 2.236936) < 0.01);
  assert.equal(p.winddir, 270);
  assert.equal(p.uv, 3);
  assert.equal(p.lightning_day, 0);
  assert.equal(p.lightning_hour, 0);
  assert.equal(p.baromrelin, undefined, "no sea-level pressure until REST supplies the offset");
});

test("REST adds sea-level pressure, trend, feels-like, sun times and condition", () => {
  const { helper, last } = makeHelper();
  helper._onObservation(obs());
  helper._onForecast(restData());
  const p = last("TEMPEST_DATA").p.lastData;
  assert.ok(Math.abs(p.baromrelin - 1013 * 0.0295299830714) < 0.001);
  assert.equal(p.pressureTrend, "rising");
  assert.ok(Math.abs(p.feelsLike - 66) < 0.01);
  assert.equal(p.condition, "partly_cloudy");
  assert.equal(p.dailyrainin, 0.12);
  assert.ok(p.sunrise && p.sunset);
});

test("live station pressure is shifted by the REST sea-level offset", () => {
  const { helper, last } = makeHelper();
  helper._onForecast(restData()); // offset = 33 mb
  helper._onObservation(obs({ pressure: 990 }));
  const p = last("TEMPEST_DATA").p.lastData;
  assert.ok(Math.abs(p.baromrelin - 1023 * 0.0295299830714) < 0.001);
});

test("forecast items are converted and mapped to animation keys", () => {
  const { helper, last } = makeHelper();
  helper._onForecast(restData());
  const f = last("TEMPEST_FORECAST").p.forecast;
  assert.equal(f.length, 2);
  assert.equal(f[0].cond, "clear");
  assert.equal(f[1].cond, "rain");
  assert.equal(f[1].precip, 70);
  assert.equal(f[0].high, 70);
  helper.config.units = "metric";
  assert.ok(Math.abs(helper._forecastItems()[0].high - 21.11) < 0.01);
});

test("rain accumulates over the last hour only", () => {
  const { helper, last } = makeHelper();
  const t = Math.floor(Date.now() / 1000);
  helper._onObservation(obs({ time: t - 70 * 60, rain: 5 }));
  helper._onObservation(obs({ time: t - 60, rain: 2.54 }));
  helper._onObservation(obs({ time: t, rain: 2.54 }));
  const p = last("TEMPEST_DATA").p.lastData;
  assert.ok(Math.abs(p.hourlyrainin - 0.2) < 0.001);
});

test("a replayed observation is not counted twice", () => {
  const { helper, last } = makeHelper();
  const t = Math.floor(Date.now() / 1000);
  helper._onObservation(obs({ time: t, rain: 2.54 }));
  helper._onObservation(obs({ time: t, rain: 2.54 }));
  assert.ok(Math.abs(last("TEMPEST_DATA").p.lastData.hourlyrainin - 0.1) < 0.001);
});

test("lightning strikes are counted and the last strike distance is converted to miles", () => {
  const { helper, last } = makeHelper();
  const t = Math.floor(Date.now() / 1000);
  helper._onObservation(obs({ time: t - 60, strikes: 2, strikeKm: 10 }));
  helper._onObservation(obs({ time: t, strikes: 1, strikeKm: 5 }));
  const p = last("TEMPEST_DATA").p.lastData;
  assert.equal(p.lightning_hour, 3);
  assert.equal(p.lightning_day, 3);
  assert.equal(p.lightning_time, t * 1000);
  assert.ok(Math.abs(p.lightning_distance - 5 * 0.621371192) < 0.001);
});

test("implausible observations are ignored", () => {
  const { helper, notifications } = makeHelper();
  helper._onObservation(obs({ tempC: 500 }));
  helper._handleMessage("not json");
  helper._handleMessage(JSON.stringify({ type: "obs_st", obs: [[1, 2]] }));
  assert.equal(notifications.length, 0);
});

test("obs_st websocket messages are routed to _onObservation", () => {
  const { helper, last } = makeHelper();
  helper._handleMessage(JSON.stringify({ type: "obs_st", obs: [obs()] }));
  assert.ok(last("TEMPEST_DATA"));
});

test("missing credentials produce a CONFIG error", () => {
  const { helper, last } = makeHelper();
  helper._initialize({ token: "", deviceId: "", stationId: "" });
  assert.equal(last("TEMPEST_ERROR").p.code, "CONFIG");
});

test("_conditionFromIcon maps Tempest icon names", () => {
  const { helper } = makeHelper();
  assert.equal(helper._conditionFromIcon("possibly-thunderstorm-night"), "thunderstorm");
  assert.equal(helper._conditionFromIcon("foggy"), "fog");
  assert.equal(helper._conditionFromIcon("cloudy"), "cloud");
  assert.equal(helper._conditionFromIcon("clear-night"), "clear");
  assert.equal(helper._conditionFromIcon(undefined), null);
});

test("the current sky ignores a mere chance of precipitation", () => {
  const { helper } = makeHelper();
  assert.equal(helper._currentConditionFromIcon("possibly-rainy-day"), "cloud");
  assert.equal(helper._currentConditionFromIcon("possibly-snow-night"), "cloud");
  assert.equal(helper._currentConditionFromIcon("rainy"), "rain");
  assert.equal(helper._currentConditionFromIcon("clear-day"), "clear");
  assert.equal(helper._conditionFromIcon("possibly-rainy-day"), "rain", "forecast tiles keep their mapping");
});

test("the forecast gets each day's prevailing wind from the hourly forecast", () => {
  const { helper, last } = makeHelper();
  const day0 = 1795500000;
  const hours = [];
  // Day 0: 12 hours of 10 mph from the west plus 12 calm hours from the east; day 1: northerly 6 mph.
  for (let h = 0; h < 12; h++) hours.push({ time: day0 + h * 3600, wind_avg: 10, wind_direction: 270 });
  for (let h = 12; h < 24; h++) hours.push({ time: day0 + h * 3600, wind_avg: 1, wind_direction: 90 });
  for (let h = 0; h < 24; h++) hours.push({ time: day0 + 86400 + h * 3600, wind_avg: 6, wind_direction: 355 + (h % 2) * 10 });
  const data = restData();
  data.forecast.hourly = hours;
  helper._onForecast(data);
  const f = last("TEMPEST_FORECAST").p.forecast;
  assert.equal(Math.round(f[0].windAvgMph * 10) / 10, 5.5);
  assert.ok(Math.abs(f[0].windDir - 270) < 1, `speed-weighted, so the calm easterly hours barely count: ${f[0].windDir}`);
  assert.equal(f[1].windAvgMph, 6);
  assert.ok(f[1].windDir > 355 || f[1].windDir < 5, `northerly: ${f[1].windDir}`);
});

test("days without hourly data get no wind", () => {
  const { helper, last } = makeHelper();
  helper._onForecast(restData());
  const f = last("TEMPEST_FORECAST").p.forecast;
  assert.equal(f[0].windAvgMph, null);
  assert.equal(f[0].windDir, null);
});

test("the sun's height is computed correctly", () => {
  const { helper } = makeHelper();
  // Spring, TX (30.05 N, 95.5 W) on 5 Dec 2026 at 10:20 CST: about 32 degrees up.
  const e = helper._sunElevation(30.05, -95.5, Date.UTC(2026, 11, 5, 16, 20));
  assert.ok(Math.abs(e - 31.9) < 1.5, `elevation ${e}`);
  assert.ok(helper._sunElevation(30.05, -95.5, Date.UTC(2026, 11, 5, 4, 0)) < 0, "night");
});

test("the solar sensor tells overcast from clear when Tempest's icon says sunny", () => {
  const { helper } = makeHelper();
  helper.location = { lat: 30.05, lon: -95.5 };
  const now = Date.UTC(2026, 11, 5, 16, 20);
  const feed = (w) => {
    helper.solarLog = [];
    for (let m = 0; m < 10; m++) helper.solarLog.push({ t: now - m * 60000, w });
  };
  feed(130); // ~520 W/m2 would be a clear sky here
  assert.equal(helper._skyFromSolar(now), "cloud");
  feed(330);
  assert.equal(helper._skyFromSolar(now), "partly_cloudy");
  feed(500);
  assert.equal(helper._skyFromSolar(now), "clear");
  assert.equal(helper._skyFromSolar(Date.UTC(2026, 11, 5, 23, 55)), null, "sun too low to tell");
  helper.location = null;
  assert.equal(helper._skyFromSolar(now), null, "no location yet");
  helper.location = { lat: 30.05, lon: -95.5 };
  helper.solarLog = helper.solarLog.slice(0, 2);
  assert.equal(helper._skyFromSolar(now), null, "too few readings");
});

test("the forecast response gives the helper its location", () => {
  const { helper } = makeHelper();
  const data = restData();
  data.latitude = 30.05;
  data.longitude = -95.5;
  helper._onForecast(data);
  assert.deepEqual({ ...helper.location }, { lat: 30.05, lon: -95.5 });
});

test("the dew point is plausible", () => {
  const { helper } = makeHelper();
  assert.ok(Math.abs(helper._dewPointF(20, 50) - 48.7) < 0.3);
});

test("the helper sends every forecast day regardless of forecastDays (the card slices it)", () => {
  const { helper, last } = makeHelper();
  helper.config.forecastDays = 1;
  helper._onForecast(restData());
  assert.equal(last("TEMPEST_FORECAST").p.forecast.length, 2);
});

test("window layout: live readings build a 10-minute temperature trend", () => {
  const { helper } = makeHelper();
  helper.config.trend = true;
  helper.config.trendHours = 2;
  const start = Math.floor(Date.now() / 1000) - 90 * 60;
  for (let i = 0; i <= 90; i += 1) helper._onObservation(obs({ time: start + i * 60, tempC: 20 + i / 90 }));
  const pts = helper._buildPayload().tempTrend;
  assert.ok(pts.length >= 9 && pts.length <= 11, `got ${pts.length} points`);
  assert.equal(pts[pts.length - 1].f, 69.8); // ends on the latest reading (21 C)
  assert.ok(pts.every((p, i) => i === 0 || p.t > pts[i - 1].t));
});

test("window layout: stored observations fill the trend after a restart", () => {
  const { helper } = makeHelper();
  helper.config.trend = true;
  helper.config.trendHours = 6;
  const now = Math.floor(Date.now() / 1000);
  const rows = [];
  for (let i = 0; i < 300; i += 1) rows.push(obs({ time: now - 300 * 60 + i * 60, tempC: 25 }));
  helper._mergeHistory(rows);
  helper._mergeHistory(rows); // the same rows twice are not double counted
  assert.equal(helper.tempLog.length, 300);
  helper._onObservation(obs({ tempC: 25 }));
  assert.ok(helper._buildPayload().tempTrend.length >= 30);
});

test("the trend is left out when the classic layout is used", () => {
  const { helper } = makeHelper();
  helper._onObservation(obs());
  assert.equal(helper._buildPayload().tempTrend, undefined);
  assert.equal(helper.tempLog.length, 0);
});

// ---- NWS forecast source ----------------------------------------------------------------------

const NWS_FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "nws-forecast.json"), "utf8"));

function nwsHelper(config = {}) {
  const ctx = makeHelper();
  Object.assign(ctx.helper.config, { forecastSource: "nws", latitude: 30.045, longitude: -95.554 }, config);
  return ctx;
}

test("NWS periods fold into one item per day with high, low, rain chance and wind", () => {
  const { helper } = nwsHelper();
  const days = helper._nwsDays(NWS_FIXTURE.properties.periods);
  assert.equal(days.length, 7);
  const [today, thu, fri, sat, sun] = days;
  assert.deepEqual([today.high, today.low, today.precip, today.windAvgMph, today.windDir], [61, 42, 8, 2.5, 0]);
  assert.equal(today.conditions, "Mostly Cloudy");
  assert.equal(today.cond, "cloud");
  assert.deepEqual([thu.high, thu.low, thu.cond], [66, 37, "clear"]);
  assert.equal(fri.cond, "clear"); // the night's rain chance does not touch the day
  assert.equal(sat.cond, "thunderstorm");
  assert.equal(sat.precip, 59);
  assert.equal(sat.conditions, "Showers and Thunderstorms Likely");
  assert.equal(sun.cond, "thunderstorm");
  assert.equal(sun.precip, 67);
  assert.equal(today.dayStart, Date.parse("2026-12-09T00:00:00-06:00") / 1000);
});

test("NWS also accepts the flat form without a properties wrapper", async () => {
  const { helper } = nwsHelper();
  helper.nwsUrl = "https://api.weather.gov/x";
  helper.nwsUrlFor = "30.0450,-95.5540";
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => NWS_FIXTURE.properties });
  try {
    await helper._fetchNws();
  } finally {
    global.fetch = realFetch;
  }
  assert.equal(helper.nws.days.length, 7);
});

test("rain wording only picks the rain picture at the configured chance", () => {
  const { helper } = nwsHelper();
  assert.equal(helper._nwsCondition("Slight Chance Rain Showers", "", 20), "partly_cloudy");
  assert.equal(helper._nwsCondition("Chance Rain Showers", "Mostly cloudy.", 20), "cloud");
  assert.equal(helper._nwsCondition("Rain Showers Likely", "", 60), "rain");
  assert.equal(helper._nwsCondition("Rain Showers Likely", "", 40), "rain");
  assert.equal(helper._nwsCondition("Rain Showers Likely", "", 39), "partly_cloudy");
  assert.equal(helper._nwsCondition("Snow", "", 80), "snow");
  assert.equal(helper._nwsCondition("Freezing Rain", "", 80), "sleet");
  assert.equal(helper._nwsCondition("Patchy Fog", "", 0), "fog");
  assert.equal(helper._nwsCondition("Sunny", "", 0), "clear");
  assert.equal(helper._nwsCondition("Partly Sunny", "", 0), "partly_cloudy");
  helper.config.nwsRainPictureChance = 20;
  const days = helper._nwsDays([
    { startTime: "2026-12-09T06:00:00-06:00", isDaytime: true, temperature: 60, probabilityOfPrecipitation: { value: 20 },
      windSpeed: "5 mph", windDirection: "S", shortForecast: "Slight Chance Rain Showers", detailedForecast: "" }
  ]);
  assert.equal(days[0].cond, "rain");
});

test("NWS wind text is parsed to an average speed and a compass bearing", () => {
  const { helper } = nwsHelper();
  assert.deepEqual(helper._nwsWind("5 to 10 mph", "NW"), { speed: 7.5, dir: 315 });
  assert.deepEqual(helper._nwsWind("15 mph", "SSE"), { speed: 15, dir: 157.5 });
  assert.deepEqual(helper._nwsWind("", ""), { speed: null, dir: null });
});

test("a null rain chance counts as zero", () => {
  const { helper } = nwsHelper();
  const days = helper._nwsDays([
    { startTime: "2026-12-09T06:00:00-06:00", isDaytime: true, temperature: 60, probabilityOfPrecipitation: { value: null },
      windSpeed: "5 mph", windDirection: "S", shortForecast: "Sunny", detailedForecast: "" }
  ]);
  assert.equal(days[0].precip, 0);
});

test("after the day period has passed, today's high and low come from the Tempest", () => {
  const { helper } = nwsHelper();
  const dayStart = Date.parse("2026-12-09T00:00:00-06:00") / 1000;
  helper.forecast = [{ dayStart, high: 64, low: 40, conditions: "x", icon: "clear-day" }];
  const days = helper._nwsDays([
    { startTime: "2026-12-09T18:00:00-06:00", isDaytime: false, temperature: 44, probabilityOfPrecipitation: { value: 5 },
      windSpeed: "5 mph", windDirection: "N", shortForecast: "Mostly Clear", detailedForecast: "" }
  ]);
  assert.equal(days[0].high, 64);
  assert.equal(days[0].low, 44); // NWS's own low wins
});

test("NWS days are converted for the card, with metric on request", () => {
  const { helper } = nwsHelper();
  helper.nws = { days: helper._nwsDays(NWS_FIXTURE.properties.periods), at: Date.now() };
  let items = helper._forecastItems();
  assert.equal(items[0].high, 61);
  assert.equal(items[0].cond, "cloud");
  assert.equal(items[0].phrase, "Mostly Cloudy");
  helper.config.units = "metric";
  items = helper._forecastItems();
  assert.ok(Math.abs(items[0].high - 16.11) < 0.01);
});

test("the Tempest forecast is used when NWS is not selected, stale, or missing", () => {
  const { helper } = nwsHelper();
  const tempest = [{ dayStart: 1, high: 70, low: 50, conditions: "Clear", icon: "clear-day", precip: 0 }];
  helper.forecast = tempest;
  assert.equal(helper._activeForecast(), tempest); // NWS not fetched yet
  helper.nws = { days: [{ dayStart: 2 }], at: Date.now() };
  assert.equal(helper._activeForecast(), helper.nws.days);
  helper.nws.at = Date.now() - 7 * 60 * MIN; // stale
  assert.equal(helper._activeForecast(), tempest);
  helper.nws.at = Date.now();
  helper.config.forecastSource = "tempest";
  assert.equal(helper._activeForecast(), tempest);
});

test("fetching NWS asks /points once, then the forecast, and sends the days", async () => {
  const { helper, last } = nwsHelper({ nwsContact: "me@example.com" });
  helper.generation = helper.generation || 0;
  const urls = [];
  const headers = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    urls.push(url);
    headers.push(opts.headers["User-Agent"]);
    const body = url.includes("/points/")
      ? { properties: { forecast: "https://api.weather.gov/gridpoints/HGX/1,2/forecast" } }
      : NWS_FIXTURE;
    return { ok: true, status: 200, json: async () => body };
  };
  try {
    await helper._fetchNws();
    await helper._fetchNws();
  } finally {
    global.fetch = realFetch;
  }
  assert.equal(urls[0], "https://api.weather.gov/points/30.0450,-95.5540");
  assert.equal(urls.filter((u) => u.includes("/points/")).length, 1);
  assert.equal(urls.length, 3);
  assert.match(headers[0], /me@example\.com/);
  const sent = last("TEMPEST_FORECAST");
  assert.equal(sent.p.forecast.length, 7);
  assert.equal(sent.p.forecast[3].cond, "thunderstorm");
});

test("a failed NWS call keeps the Tempest forecast and schedules a retry", async () => {
  const { helper } = nwsHelper();
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  try {
    await helper._fetchNws();
  } finally {
    global.fetch = realFetch;
  }
  assert.ok(!helper.nws || !helper.nws.days);
  assert.ok(helper.nwsRetryTimer);
  clearTimeout(helper.nwsRetryTimer);
});
