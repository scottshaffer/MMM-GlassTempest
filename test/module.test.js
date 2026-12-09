/* Front-end tests for MMM-GlassTempest.js (minimal fake DOM, no browser). */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const MODULE_PATH = path.join(__dirname, "..", "MMM-GlassTempest.js");
const MIN = 60 * 1000;

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.listeners = {};
    this._classes = new Set();
    this.textContent = "";
    this.innerHTML = "";
    this.id = "";
    this.style = { setProperty() {} };
    this.classList = {
      add: (c) => this._classes.add(c),
      remove: (c) => this._classes.delete(c),
      contains: (c) => this._classes.has(c)
    };
  }
  get className() {
    return [...this._classes].join(" ");
  }
  set className(v) {
    this._classes = new Set(`${v}`.split(/\s+/).filter(Boolean));
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }
  fire(type, ev = {}) {
    (this.listeners[type] || []).forEach((fn) => fn(Object.assign({ preventDefault() {} }, ev)));
  }
  appendChild(c) {
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  removeChild(c) {
    this.children = this.children.filter((x) => x !== c);
    c.parentNode = null;
  }
}

function setup(overrides = {}) {
  const body = new FakeElement("body");
  const sent = [];
  const notes = [];
  const sandbox = {
    Module: { register: (n, d) => (sandbox.def = d) },
    Log: { info() {}, log() {}, warn() {}, error() {} },
    window: undefined,
    navigator: undefined,
    console,
    document: {
      body,
      createElement: (t) => new FakeElement(t),
      listeners: {},
      addEventListener(type, fn) {
        (this.listeners[type] = this.listeners[type] || []).push(fn);
      },
      removeEventListener(type, fn) {
        this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn);
      }
    },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(MODULE_PATH, "utf8"), sandbox, { filename: MODULE_PATH });
  const m = Object.assign({}, sandbox.def, {
    name: "MMM-GlassTempest",
    identifier: "module_1_MMM-GlassTempest",
    config: Object.assign({}, sandbox.def.defaults, { animateIcons: false, token: "t", deviceId: "1", stationId: "2" }, overrides),
    sendSocketNotification: (n, p) => sent.push({ n, p }),
    sendNotification: (n, p) => notes.push({ n, p }),
    updateDom() {},
    file: (f) => f
  });
  m.start();
  m.isDomReady = true;
  return { m, sent, notes, body, doc: sandbox.document, sandbox };
}

function text(el) {
  let out = `${el.className} ${el.textContent} ${el.innerHTML}`;
  el.children.forEach((c) => (out += ` ${text(c)}`));
  return out;
}

test("start sends TEMPEST_INIT with the WeatherFlow credentials", () => {
  const { sent } = setup();
  const init = sent.find((x) => x.n === "TEMPEST_INIT");
  assert.ok(init);
  assert.equal(init.p.token, "t");
  assert.equal(init.p.deviceId, "1");
  assert.equal(init.p.stationId, "2");
});

test("TEMPEST_DATA renders the card and broadcasts conditions", () => {
  const { m, notes } = setup();
  m.socketNotificationReceived("TEMPEST_DATA", {
    lastData: { tempf: 68, humidity: 50, windspeedmph: 9, winddir: 270, baromrelin: 29.9, pressureTrend: "rising", condition: "rain", feelsLike: 66, uv: 3, lightning_day: 0, lightning_hour: 0 }
  });
  const html = text(m.getDom());
  assert.match(html, /68\.0/);
  assert.match(html, /Humidity: 50%/);
  assert.match(html, /Wind: 9\.0 mph \(W\)/);
  assert.match(html, /Pressure: 29\.90 inHg \(Rising\)/);
  assert.match(html, /fa-cloud-rain/);
  assert.ok(notes.find((x) => x.n === "AMBIENT_WEATHER_DATA"));
});

test("WeatherFlow's current condition is used unless the gauge measures rain", () => {
  const { m } = setup();
  assert.equal(m._currentCondition({ tempf: 60, humidity: 50, condition: "partly_cloudy" }), "partly_cloudy");
  assert.equal(m._currentCondition({ tempf: 60, humidity: 50, condition: "clear", hourlyrainin: 0.5 }), "rain");
  assert.equal(m._currentCondition({ tempf: 60, humidity: 50 }), "cloud", "heuristic fallback");
});

test("forecast items render with the precipitation chance", () => {
  const { m } = setup({ forecastDays: 2 });
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 68, humidity: 50 } });
  m.socketNotificationReceived("TEMPEST_FORECAST", {
    forecast: [
      { date: "2026-11-24T06:00:00Z", high: 70, low: 50, phrase: "Sunny", cond: "clear", precip: 10, isDaytime: true },
      { date: "2026-11-25T06:00:00Z", high: 60, low: 40, phrase: "Rain", cond: "rain", precip: 70, isDaytime: true }
    ]
  });
  const html = text(m.getDom());
  assert.match(html, /2-Day Forecast/);
  assert.match(html, /70°/);
  assert.match(html, /70%/);
});

test("errors show a readable message until data arrives", () => {
  const { m } = setup();
  m.socketNotificationReceived("TEMPEST_ERROR", { code: "AUTH", message: "x" });
  assert.match(text(m.getDom()), /rejected the token/);
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 70 } });
  assert.doesNotMatch(text(m.getDom()), /rejected the token/);
});

test("a new strike in the data stream raises the notification and the banner", () => {
  const { m, notes, body } = setup();
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 70, lightning_day: 0, lightning_hour: 0 } });
  m.socketNotificationReceived("TEMPEST_DATA", {
    lastData: { tempf: 70, lightning_day: 1, lightning_hour: 1, lightning_time: Date.now(), lightning_distance: 3 }
  });
  assert.equal(notes.filter((x) => x.n === "AMBIENT_LIGHTNING").length, 1);
  const banner = body.children.find((c) => c.classList.contains("gt-lightning-alert"));
  assert.ok(banner);
  assert.ok(banner.classList.contains("gt-lightning-danger"));
});

test("the first packet only baselines the lightning counters", () => {
  const { m, notes } = setup();
  m.socketNotificationReceived("TEMPEST_DATA", {
    lastData: { tempf: 70, lightning_day: 5, lightning_hour: 2, lightning_time: Date.now() - MIN }
  });
  assert.equal(notes.filter((x) => x.n === "AMBIENT_LIGHTNING").length, 0);
});

test("metric units convert temperature and wind", () => {
  const { m } = setup({ units: "metric" });
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 212, windspeedmph: 10, winddir: 0, humidity: 40 } });
  const html = text(m.getDom());
  assert.match(html, /100\.0/);
  assert.match(html, /16\.1 km\/h/);
});

test("reduced motion adds the class that stops the background animation", () => {
  const { m } = setup({ reduceMotion: true });
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 70 } });
  assert.ok(m.getDom().classList.contains("gt-reduced"));
  const full = setup({ reduceMotion: false, performanceProfile: "full" });
  full.m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 70 } });
  assert.ok(!full.m.getDom().classList.contains("gt-reduced"));
});

test("dayMode: day / night are fixed; none leaves it to the theme", () => {
  assert.ok(setup({ dayMode: "day" }).m.getDom().classList.contains("gt-light"));
  assert.ok(!setup({ dayMode: "night" }).m.getDom().classList.contains("gt-light"));
  const { m } = setup();
  assert.equal(m.isDay, null);
  assert.ok(!m.getDom().classList.contains("gt-light"));
});

test("dayMode auto follows the station's own sunrise and sunset, card and banner", () => {
  const { m, body } = setup({ dayMode: "auto" });
  const now = Date.now();
  // Sun up: sunrise an hour ago, sunset in an hour
  m.socketNotificationReceived("TEMPEST_DATA", {
    lastData: { tempf: 60, lightning_day: 0, lightning_hour: 0,
      sunrise: new Date(now - 60 * MIN).toISOString(), sunset: new Date(now + 60 * MIN).toISOString() }
  });
  assert.equal(m.isDay, true);
  const card = m.getDom();
  assert.ok(card.classList.contains("gt-light"));
  // A strike while it is light: the banner gets the light look too
  m.socketNotificationReceived("TEMPEST_DATA", {
    lastData: { tempf: 60, lightning_day: 1, lightning_hour: 1, lightning_time: now, lightning_distance: 20,
      sunrise: new Date(now - 60 * MIN).toISOString(), sunset: new Date(now + 60 * MIN).toISOString() }
  });
  const banner = body.children.find((c) => c.classList.contains("gt-lightning-alert"));
  assert.ok(banner.classList.contains("gt-light"));
  // Sunset has passed: the live card and banner flip back without a re-render
  m.weatherData.sunset = new Date(now - 1 * MIN).toISOString();
  m.weatherData.sunrise = new Date(now - 10 * 60 * MIN).toISOString();
  m._updateDayMode();
  assert.equal(m.isDay, false);
  assert.ok(!card.classList.contains("gt-light"));
  assert.ok(!banner.classList.contains("gt-light"));
});

test("dayMode auto uses dayStart/dayEnd until sun times are known", () => {
  const { m } = setup({ dayMode: "auto", dayStart: "07:00", dayEnd: "19:00" });
  assert.equal(m._computeIsDay(new Date(2026, 10, 24, 6, 59)), false);
  assert.equal(m._computeIsDay(new Date(2026, 10, 24, 12, 0)), true);
  assert.equal(m._computeIsDay(new Date(2026, 10, 24, 19, 0)), false);
});

test("the lightning row shows only today's strikes", () => {
  const { m } = setup();
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 70, lightning_day: 3, lightning_hour: 2 } });
  const html = text(m.getDom());
  assert.match(html, /Lightning: 3 strikes today/);
  assert.doesNotMatch(html, /last hr/);
});

test("the strike banner no longer reports a last-hour count", () => {
  const { m, body } = setup();
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 70, lightning_day: 0, lightning_hour: 0 } });
  m.socketNotificationReceived("TEMPEST_DATA", {
    lastData: { tempf: 70, lightning_day: 4, lightning_hour: 4, lightning_time: Date.now(), lightning_distance: 3 }
  });
  const banner = body.children.find((c) => c.classList.contains("gt-lightning-alert"));
  assert.ok(banner);
  assert.doesNotMatch(text(banner), /last hour/);
});

test("rain today is shown in inches, or millimetres when metric", () => {
  const imperial = setup();
  imperial.m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60, dailyrainin: 0.12 } });
  assert.match(text(imperial.m.getDom()), /Rain today: 0\.12 in/);
  const metric = setup({ units: "metric" });
  metric.m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60, dailyrainin: 0.2 } });
  assert.match(text(metric.m.getDom()), /Rain today: 5\.1 mm/);
});

test("rain today shows a dash until the daily total arrives, and can be switched off", () => {
  const { m } = setup();
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60 } });
  assert.match(text(m.getDom()), /Rain today: -/);
  const off = setup({ showRainToday: false });
  off.m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60, dailyrainin: 0.12 } });
  assert.doesNotMatch(text(off.m.getDom()), /Rain today/);
});

// ---- forecast popup ----------------------------------------------------------------------

function findAll(el, pred, out = []) {
  if (pred(el)) out.push(el);
  el.children.forEach((c) => findAll(c, pred, out));
  return out;
}

const week = Array.from({ length: 7 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 10, 25 + i, 12)).toISOString(),
  high: 60 - i, low: 46 - i, phrase: `Day ${i}`, cond: "clear", precip: i * 10, isDaytime: true,
  windDir: i === 0 ? 225 : null, windAvgMph: i === 6 ? null : 8 + i
}));

function withForecast(overrides) {
  const ctx = setup(overrides);
  ctx.m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60 } });
  ctx.m.socketNotificationReceived("TEMPEST_FORECAST", { forecast: week });
  return ctx;
}

test("the card shows forecastDays days but the helper data holds the full week", () => {
  const { m } = withForecast({ forecastDays: 3 });
  const dom = m.getDom();
  assert.equal(findAll(dom, (e) => e.className === "forecast-day").length, 3);
});

test("the forecast panel is a tappable button", () => {
  const { m } = withForecast();
  const panel = findAll(m.getDom(), (e) => e.classList.contains("forecast"))[0];
  assert.equal(panel.attrs.role, "button");
  assert.equal(panel.attrs.tabindex, "0");
  assert.ok(panel.classList.contains("forecast-interactive"));
});

test("forecastPopup: false leaves the panel inert", () => {
  const { m, body } = withForecast({ forecastPopup: false });
  const panel = findAll(m.getDom(), (e) => e.classList.contains("forecast"))[0];
  assert.equal(panel.attrs.role, undefined);
  panel.fire("click");
  assert.equal(body.children.filter((c) => c.classList.contains("gt-popup-overlay")).length, 0);
});

test("tapping the forecast panel opens a 7-day popup", () => {
  const { m, body } = withForecast({ forecastDays: 3 });
  findAll(m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  const overlay = body.children.find((c) => c.classList.contains("gt-popup-overlay"));
  assert.ok(overlay);
  // The same tiles as the card's 3-day panel: name, high/low, icon, conditions, chance of rain.
  const tiles = findAll(overlay, (e) => e.className === "forecast-day");
  assert.equal(tiles.length, 7);
  assert.match(text(overlay), /7-Day Forecast/);
  tiles.forEach((tile) => {
    ["forecast-name", "forecast-temps", "forecast-icon", "forecast-text", "forecast-precip"].forEach((cls) =>
      assert.ok(findAll(tile, (e) => e.className === cls).length === 1, `${cls} present`)
    );
  });
  assert.match(text(tiles[6]), /Day 6/);
  assert.match(text(tiles[6]), /60%/);
  assert.match(text(tiles[0]), /60°/);
  assert.match(text(tiles[0]), /46°/);
});

test("the 7-day popup shows each day's prevailing wind, the 3-day card does not", () => {
  const { m, body } = withForecast();
  assert.equal(findAll(m.getDom(), (e) => e.className === "forecast-wind").length, 0);
  findAll(m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  const overlay = body.children.find((c) => c.classList.contains("gt-popup-overlay"));
  const winds = findAll(overlay, (e) => e.className === "forecast-wind");
  assert.equal(winds.length, 6, "a day without wind data shows no wind line");
  assert.match(winds[0].innerHTML, /SW 8 mph/);
  assert.match(winds[0].innerHTML, /fa-arrow-up.*rotate\(45deg\)/, "wind from the SW blows toward the NE");
  assert.match(winds[1].innerHTML, /fa-wind/, "no direction: plain wind icon");
  assert.match(winds[1].innerHTML, /9 mph/);
  assert.doesNotMatch(winds[1].innerHTML, /[NSEW]{1,3} 9/, "no direction when the wind is too variable");

  const metric = withForecast({ units: "metric" });
  metric.m.getDom();
  findAll(metric.m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  const mo = metric.sandbox.document.body.children.find((c) => c.classList.contains("gt-popup-overlay"));
  assert.match(findAll(mo, (e) => e.className === "forecast-wind")[0].innerHTML, /SW 13 km\/h/);

  const off = withForecast({ showForecastWind: false });
  findAll(off.m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  const oo = off.sandbox.document.body.children.find((c) => c.classList.contains("gt-popup-overlay"));
  assert.equal(findAll(oo, (e) => e.className === "forecast-wind").length, 0);
});

test("a tap anywhere on the popup, or Escape, closes it", () => {
  const { m, body, doc } = withForecast();
  const open = () => findAll(m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  const count = () => body.children.filter((c) => c.classList.contains("gt-popup-overlay")).length;

  open();
  assert.equal(count(), 1);
  body.children.find((c) => c.classList.contains("gt-popup-overlay")).fire("click");
  assert.equal(count(), 0);
  assert.equal((doc.listeners.keydown || []).length, 0, "the key handler is removed");

  open();
  doc.listeners.keydown.forEach((fn) => fn({ key: "Escape" }));
  assert.equal(count(), 0);

  open();
  open();
  assert.equal(count(), 1, "re-opening never stacks popups");
});

test("the popup has a round close button; tapping the card itself leaves it open", () => {
  const { m, body } = withForecast();
  const open = () => findAll(m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  const count = () => body.children.filter((c) => c.classList.contains("gt-popup-overlay")).length;

  open();
  const overlay = body.children.find((c) => c.classList.contains("gt-popup-overlay"));
  const card = findAll(overlay, (e) => e.className === "gt-popup-card")[0];
  card.fire("click", { stopPropagation() {} });
  assert.equal(count(), 1, "a tap on the card does not close it");
  findAll(overlay, (e) => e.className === "gt-popup-close")[0].fire("click");
  assert.equal(count(), 0, "the close button closes it");
});

test("suspend closes the popup", () => {
  const { m, body } = withForecast();
  findAll(m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  m.suspend();
  assert.equal(body.children.filter((c) => c.classList.contains("gt-popup-overlay")).length, 0);
});

test("the popup is light in day mode, so its icons and text are dark like the card's", () => {
  const day = withForecast({ dayMode: "day" });
  findAll(day.m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  assert.ok(day.body.children.find((c) => c.classList.contains("gt-popup-overlay")).classList.contains("gt-light"));

  const night = withForecast({ dayMode: "night" });
  findAll(night.m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  assert.ok(!night.body.children.find((c) => c.classList.contains("gt-popup-overlay")).classList.contains("gt-light"));

  // dayMode "none" follows a theme's body.mm-day
  const themed = withForecast({ dayMode: "none" });
  themed.body.classList.add("mm-day");
  findAll(themed.m.getDom(), (e) => e.classList.contains("forecast"))[0].fire("click");
  assert.ok(themed.body.children.find((c) => c.classList.contains("gt-popup-overlay")).classList.contains("gt-light"));
});

const layout = (m) => {
  const { scale, cols } = m._popupLayout();
  return [scale, cols]; // plain array: objects built in the vm sandbox fail strict deepEqual
};

test("the popup is 2x by default and shrinks to fit a smaller screen", () => {
  const { m, sandbox } = setup();
  assert.deepEqual(layout(m), [2, 7], "no window: assumes 1920x1080");

  sandbox.window = { innerWidth: 1920, innerHeight: 1080 };
  assert.deepEqual(layout(m), [2, 7]);

  sandbox.window = { innerWidth: 1366, innerHeight: 768 };
  const [scale, cols] = layout(m);
  assert.equal(cols, 7);
  assert.ok(scale > 1.4 && scale < 1.6, `scaled to fit: ${scale}`);

  sandbox.window = { innerWidth: 500, innerHeight: 900 };
  assert.equal(layout(m)[1], 4, "a very narrow screen uses two rows");
});

test("forecastPopupScale sets the popup size, capped at 3", () => {
  assert.deepEqual(layout(setup({ forecastPopupScale: 1 }).m), [1, 7]);
  const { m, sandbox } = setup({ forecastPopupScale: 99 });
  sandbox.window = { innerWidth: 4000, innerHeight: 3000 };
  assert.equal(layout(m)[0], 3);
});

test("window layout: scene, glass plate, trend, humidity and the day's forecast", () => {
  const { m, sent } = setup({ layout: "window", title: "Gleannloch Farms", dayMode: "day" });
  assert.equal(sent.find((x) => x.n === "TEMPEST_INIT").p.trend, true);
  const now = Date.now();
  m.socketNotificationReceived("TEMPEST_FORECAST", {
    forecast: [
      { date: new Date(now).toISOString(), high: 66, low: 57, phrase: "Rain Likely", cond: "rain", precip: 70 },
      { date: new Date(now + 86400000).toISOString(), high: 74, low: 58, phrase: "Partly Cloudy", cond: "partly_cloudy", precip: 10 }
    ]
  });
  m.socketNotificationReceived("TEMPEST_DATA", {
    lastData: {
      tempf: 68.4, dateutc: now, humidity: 74, windspeedmph: 7, winddir: 135, baromrelin: 30.05, pressureTrend: "falling",
      feelsLike: 69, dewPoint: 59, uv: 2, dailyrainin: 0, lightning_day: 0, condition: "partly_cloudy",
      tempTrend: [{ t: now - 3600000, f: 71.2 }, { t: now - 1800000, f: 70 }, { t: now, f: 68.4 }]
    }
  });
  const html = text(m.getDom());
  assert.match(html, /scenes\/rain-day\.jpg/); // the picture follows the day's forecast, not the sky now
  assert.match(html, /68\.4°/);
  assert.match(html, /<polyline points="2,3 /); // oldest, warmest reading top left
  assert.match(html, /Rain 70%/);
  assert.match(html, /74%/);
  assert.match(html, /Today · Rain Likely/);
  assert.match(html, /High 66°, low 57°\. 70% chance of rain\./);
  assert.match(html, /SE 7<\/b> mph/);
  assert.doesNotMatch(html, /gt-title/); // the title moves into the window
});

test("window layout (windowScene current): the solar sensor's sky beats Tempest's sunny icon, but not its rain", () => {
  const { m } = setup({ layout: "window", dayMode: "day", windowScene: "current" });
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60, humidity: 60, condition: "clear", skyCondition: "cloud", lightning_day: 0 } });
  assert.match(text(m.getDom()), /scenes\/cloud-day\.jpg/);
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60, humidity: 60, condition: "rain", skyCondition: "cloud", lightning_day: 0 } });
  assert.match(text(m.getDom()), /scenes\/rain-day\.jpg/);
});

test("window layout: windowScene \"current\" shows the sky now, not the forecast", () => {
  const { m } = setup({ layout: "window", dayMode: "day", windowScene: "current" });
  m.forecast = [{ date: new Date().toISOString(), high: 66, low: 57, phrase: "Rain Likely", cond: "rain", precip: 70 }];
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60, humidity: 60, condition: "clear", lightning_day: 0 } });
  assert.match(text(m.getDom()), /scenes\/clear-day\.jpg/);
});

test("window layout: before sunrise the card still shows today's forecast, not tomorrow's", () => {
  const { m } = setup({ layout: "window", dayMode: "night" }); // the sun is down, but it is early morning
  const H = 3600000;
  m.forecast = [
    { date: new Date(Date.now() - 6 * H).toISOString(), high: 66, low: 57, phrase: "Sunny", cond: "clear", precip: 0 },
    { date: new Date(Date.now() + 18 * H).toISOString(), high: 74, low: 58, phrase: "Rain Likely", cond: "rain", precip: 20 }
  ];
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 50, humidity: 80, condition: "clear", lightning_day: 0 } });
  const html = text(m.getDom());
  assert.match(html, /Today · Sunny/);
  assert.match(html, /Rain 0%/);
  assert.doesNotMatch(html, /Rain 20%|20% chance of rain/);
  assert.match(html, /scenes\/clear-night\.jpg/);
});

test("window layout: a forecast that is stale across midnight still picks the right 'today'", () => {
  const { m } = setup({ layout: "window", dayMode: "day" });
  const H = 3600000;
  m.forecast = [
    { date: new Date(Date.now() - 30 * H).toISOString(), high: 60, low: 50, phrase: "Yesterday", cond: "cloud", precip: 80 },
    { date: new Date(Date.now() - 6 * H).toISOString(), high: 66, low: 57, phrase: "Sunny", cond: "clear", precip: 0 },
    { date: new Date(Date.now() + 18 * H).toISOString(), high: 74, low: 58, phrase: "Rain Likely", cond: "rain", precip: 20 }
  ];
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60, humidity: 60, condition: "clear", lightning_day: 0 } });
  const html = text(m.getDom());
  assert.match(html, /Today · Sunny/);
  assert.match(html, /Rain 0%/);
});

test("window layout: at night the picture and the text both show tomorrow's forecast", () => {
  const { m } = setup({ layout: "window", dayMode: "night" });
  const H = 3600000;
  m.forecast = [ // today began 14 hours ago, so it is evening
    { date: new Date(Date.now() - 14 * H).toISOString(), high: 66, low: 57, phrase: "Rain Likely", cond: "rain", precip: 70 },
    { date: new Date(Date.now() + 10 * H).toISOString(), high: 74, low: 58, phrase: "Partly Cloudy", cond: "partly_cloudy", precip: 10 }
  ];
  m.socketNotificationReceived("TEMPEST_DATA", { lastData: { tempf: 60, humidity: 80, condition: "clear", lightning_day: 0 } });
  const html = text(m.getDom());
  assert.match(html, /scenes\/partly_cloudy-night\.jpg/);
  assert.match(html, /Tomorrow · Partly Cloudy/);
  assert.match(html, /Trend building/);
  assert.equal(m._sceneCondition("sleet"), "snow");
  assert.equal(m._sceneCondition(undefined), "partly_cloudy");
});

test("the NWS options reach the node helper", () => {
  const { sent } = setup({ forecastSource: "nws", latitude: 30.045102, longitude: -95.554174, nwsRainPictureChance: 30 });
  const p = sent.find((x) => x.n === "TEMPEST_INIT").p;
  assert.equal(p.forecastSource, "nws");
  assert.equal(p.latitude, 30.045102);
  assert.equal(p.longitude, -95.554174);
  assert.equal(p.nwsRainPictureChance, 30);
  assert.equal(p.nwsInterval, 30);
});
