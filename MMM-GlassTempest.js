/* MMM-GlassTempest.js
 * Liquid-glass weather card with animated Lottie icons, fed by a WeatherFlow Tempest station.
 * UI and lightning logic derived from MMM-AmbientWeather; data layer in node_helper.js.
 */
/* global lottie */

Module.register("MMM-GlassTempest", {
  defaults: {
    // WeatherFlow credentials (required)
    token: "",
    deviceId: "",
    stationId: "",

    title: "Home Weather",
    units: "imperial",
    layout: "classic", // "classic" (icon card) | "window" (weather scene, glass temperature plate, trend graph)
    windowScene: "forecast", // window layout picture: the shown day's "forecast", or the "current" sky
    trendHours: 6, // window layout: hours of temperature history in the trend graph (1-24)
    debug: false, // log every data payload from the helper

    // connection tuning
    updateInterval: 5 * 60 * 1000, // forecast + current-conditions refresh (min 1 minute)
    observationTimeout: 3 * 60 * 1000, // no observation for this long: reconnect
    initialConnectionTimeout: 3 * 60 * 1000, // no first observation after connecting: report and reconnect
    watchdogInterval: 30 * 1000,
    maxReconnectDelay: 2 * 60 * 1000,
    offlineThreshold: 5 * 60 * 1000, // fade the card if no observation arrives for this long

    animateIcons: true,
    performanceProfile: "auto", // auto | pi | full
    reduceMotion: false,
    minWidth: 260,
    maxHeight: null, // optional card height cap in px; null sizes the card to its content
    showSunTimes: true,
    showUV: true,
    showRainToday: true,
    showBarometer: true,
    pressureTrendThreshold: 0.01, // inHg delta for the fallback trend
    showForecast: true,
    showForecastPrecip: true, // chance of precipitation under each forecast day
    forecastSource: "tempest", // "tempest" (WeatherFlow's forecast) or "nws" (US National Weather Service)
    nwsRainPictureChance: 40, // nws: rain/snow/storm picture only at or above this % chance
    nwsInterval: 30, // nws: minutes between forecast updates (10 or more)
    nwsContact: "github.com/scottshaffer/MMM-GlassTempest", // nws asks for a contact in the request
    latitude: null, // nws: your location; leave null to use the Tempest station's
    longitude: null,
    forecastDays: 3, // 1-5 days on the card
    showForecastWind: true, // 7-day popup: prevailing wind direction and average speed for each day
    forecastPopup: true, // tap/click the forecast panel for the full 7-day forecast
    forecastPopupSeconds: 30, // popup closes itself after this long; 0 = stay until dismissed
    forecastPopupScale: 2, // popup size multiplier (1 = compact); shrinks itself to fit a small screen

    // Notifications other modules can listen to (names kept compatible with MMM-AmbientWeather)
    weatherNotification: "AMBIENT_WEATHER_DATA",
    lightningNotification: "AMBIENT_LIGHTNING",

    showLightning: "always", // "always" | "auto" (row only on days with strikes) | "never"
    lightningAlert: true, // page-wide banner when a new strike is detected
    lightningAlertDuration: 60, // seconds the banner stays up (each new strike restarts it)
    lightningAlertCooldown: 10, // minutes after a banner closes before another strike reopens it
    lightningActiveMinutes: 30, // how long after the last strike the card shows lightning as active
    lightningDangerDistance: 6, // strikes this close (mi, or km when metric) are urgent
    lightningAlertPosition: "bottom", // "bottom" | "top"

    // Day mode (light glass), shared with MMM-GlassClock and MMM-GlassMonthlyCalendar
    dayMode: "none", // "none" (light only if a theme sets body.mm-day) | "day" | "night" | "auto"
    dayStart: "07:00", // "auto" until the station's sunrise/sunset is known
    dayEnd: "19:00",

    animations: {
      clear: { day: "clear_isDay.json", night: "clear_night.json" },
      partly_cloudy: {
        day: "partly-cloudy_isDay.json",
        night: "partly-cloudy-night.json"
      },
      cloud: { day: "overcast_isDay.json", night: "overcast-night.json" },
      rain: {
        day: "overcast-rain_isDay.json",
        night: "overcast-night-rain.json"
      },
      thunderstorm: {
        day: "thunderstorms-rain_isDay.json",
        night: "thunderstorms-night-rain.json"
      },
      fog: { day: "fog_isDay.json", night: "fog-night.json" },
      snow: {
        day: "overcast-snow_isDay.json",
        night: "overcast-night-snow.json"
      },
      sleet: {
        day: "overcast-sleet_isDay.json",
        night: "overcast-night-sleet.json"
      },
      freezing_rain: {
        // No dedicated freezing-rain animation ships in animations/; reuse the sleet icons.
        day: "overcast-sleet_isDay.json",
        night: "overcast-night-sleet.json"
      },
      default: {
        day: "clear_isDay.json",
        night: "clear_night.json"
      }
    }
  },

  getScripts() {
    // Lottie is shared with the other Glass modules (all pin lottie-web 5.10.2).
    // MagicMirror loads each module's scripts before asking the next for its
    // list, so skip it when an earlier module already provided the global.
    if (this._shouldUseLottie() && typeof lottie === "undefined") {
      return [this.file("node_modules/lottie-web/build/player/lottie.min.js")];
    }
    return [];
  },

  getStyles() {
    return [this.file("MMM-GlassTempest.css"), "font-awesome.css"];
  },

  start() {
    Log.info(`[${this.name}] Starting module`);
    this.loaded = false;
    this.weatherData = null;
    this.error = null;
    this.lastUpdate = null;
    this.offline = false;
    this.isDomReady = false;
    this.lottieInstances = []; // every live Lottie player this module owns
    this.pendingAnims = []; // containers from the latest getDom() awaiting a player
    this.renderGen = 0; // bumped on every getDom(); invalidates timers from older renders
    this.animTimer = null;
    this.suspended = false;
    this.lastPressure = null;
    this.pressureTrend = null;
    this.forecast = [];
    // Lightning: counters/time from the previous packet (the first packet only sets the baseline,
    // so a restart never re-announces an old strike), plus the page-wide banner state.
    this.lightningState = { baselined: false, day: null, time: null };
    this.lightningAlertEl = null;
    this.lightningAlertTimer = null;
    this.lightningRemoveTimer = null;
    this.lastLightningAlertEnd = 0;
    this.lastLightningAlertDanger = false;
    this.lightningCfg = this._normalizeLightningConfig(this.config);
    this.performanceProfile = this._resolvePerformanceProfile();
    this.reduceMotion =
      this.config.reduceMotion === true ||
      this.performanceProfile === "pi" ||
      (typeof window !== "undefined" &&
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.enableLottie = this.config.animateIcons && !this.reduceMotion;

    this.sendSocketNotification("TEMPEST_INIT", {
      token: this.config.token,
      deviceId: this.config.deviceId,
      stationId: this.config.stationId,
      units: this.config.units,
      forecastDays: this._forecastDays(),
      updateInterval: this.config.updateInterval,
      observationTimeout: this.config.observationTimeout,
      initialConnectionTimeout: this.config.initialConnectionTimeout,
      watchdogInterval: this.config.watchdogInterval,
      maxReconnectDelay: this.config.maxReconnectDelay,
      trend: this._isWindowLayout(),
      trendHours: this.config.trendHours,
      forecastSource: this.config.forecastSource,
      nwsRainPictureChance: this.config.nwsRainPictureChance,
      nwsInterval: this.config.nwsInterval,
      nwsContact: this.config.nwsContact,
      latitude: this.config.latitude,
      longitude: this.config.longitude
    });

    this.isDay = this._computeIsDay(new Date());
    this.offlineTimer = setInterval(() => {
      this._checkOffline();
      this._updateDayMode();
    }, 15000);
  },

  // System notification, fired once MagicMirror has attached this module's DOM node - the
  // correct signal to start calling updateDom(), rather than guessing with a fixed timeout.
  notificationReceived(notification) {
    if (notification === "DOM_OBJECTS_CREATED") {
      this.isDomReady = true;
      if (this.loaded || this.error) this.safeUpdateDom(0);
    }
    // MagicMirror sends this to the module after every updateDom() resolves (swapped or skipped),
    // so it is the deterministic moment to reap the outgoing tree and bind the new containers.
    // The bounded poll in _startAnimations() is only a fallback.
    if (notification === "MODULE_DOM_UPDATED") this._startAnimations();
  },

  socketNotificationReceived(notification, payload) {
    if (notification === "TEMPEST_DATA") {
      const data = payload && payload.lastData ? payload.lastData : payload;
      if (this.config.debug) Log.log(`[${this.name}] Tempest data:`, data);
      const pressure = this._extractPressure(data);
      if (pressure) this._updatePressureTrend(pressure.rawInHg);
      this.weatherData = data;
      this.error = null;
      this.lastUpdate = Date.now();
      this.loaded = true;
      this.offline = false;
      this._updateDayMode();
      this._trackLightning(data);
      this._broadcastCurrentConditions(data);
      // Swap instantly: a non-zero speed makes MagicMirror fade the whole module out and back in
      // on every observation (about once a minute), which shows up as a flicker.
      this.safeUpdateDom(0);
    }

    if (notification === "TEMPEST_ERROR") {
      this.error = payload;
      Log.error(`[${this.name}] ${payload?.code || "ERROR"}: ${payload?.message || "unknown error"}`);
      this.safeUpdateDom(0);
    }

    if (notification === "TEMPEST_FORECAST") {
      if (payload && Array.isArray(payload.forecast)) {
        this.forecast = payload.forecast;
      }
      this.safeUpdateDom(0);
    }
  },

  _forecastDays() {
    const n = Math.round(Number(this.config.forecastDays));
    return Number.isFinite(n) ? Math.min(5, Math.max(1, n)) : 3;
  },

  _checkOffline() {
    if (!this.lastUpdate) return;
    const age = Date.now() - this.lastUpdate;
    const wasOffline = this.offline;
    this.offline = age > this.config.offlineThreshold;
    if (this.offline !== wasOffline && this.isDomReady) this.safeUpdateDom(0);
  },

  safeUpdateDom(speed = 1000) {
    if (this.isDomReady) this.updateDom(speed);
    else setTimeout(() => this.safeUpdateDom(speed), 700);
  },

  _formatTimeIso(iso) {
    if (!iso) return "N/A";
    const d = new Date(iso);
    if (isNaN(d)) return "N/A";
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  },

  _esc(s) {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return `${s}`.replace(/[&<>"']/g, (c) => entities[c]);
  },

  _errorMessage(err) {
    const code = err?.code;
    if (code === "CONFIG") return "Tempest: token, deviceId and stationId are required in the module config.";
    if (code === "CONNECT") return "Tempest: unable to connect to the WeatherFlow realtime service.";
    if (code === "NO_DATA") return "Tempest: no observations received. Check the deviceId config value.";
    if (code === "AUTH") return "Tempest: WeatherFlow rejected the token or station ID. Check token/stationId.";
    return `Tempest error: ${err?.message || "unknown error"}`;
  },

  _windDirText(deg) {
    const dirs = [
      "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
      "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"
    ];
    const ix = Math.round(deg / 22.5) % 16;
    return dirs[ix];
  },

  // Converts a Fahrenheit reading to the configured display unit.
  _temp(f) {
    if (typeof f !== "number") return null;
    return this.config.units === "metric" ? ((f - 32) * 5) / 9 : f;
  },

  // Converts an mph reading to the configured display unit.
  _windSpeed(mph) {
    if (typeof mph !== "number") return null;
    return this.config.units === "metric" ? mph * 1.609344 : mph;
  },

  // Rain so far today (the station's local day), from WeatherFlow's daily accumulation. The
  // helper reports it in inches; metric shows millimetres. null until the first forecast fetch.
  _rainToday(d) {
    const inches = this._num(d?.dailyrainin);
    if (inches === null) return null;
    return this.config.units === "metric"
      ? { value: inches * 25.4, unit: "mm", digits: 1 }
      : { value: inches, unit: "in", digits: 2 };
  },

  _windUnit() {
    return this.config.units === "metric" ? "km/h" : "mph";
  },

  // Station-measured signals (rain/snow/fog) that are meaningful at any time of day and must win
  // over any forecast- or solar-based guess - e.g. it should never show "clear" while the gauge
  // is actively measuring rain. Returns null when nothing measured is conclusive.
  _measuredCondition(d) {
    if (!d) return null;
    const r = d.hourlyrainin || 0;
    const s = d.solarradiation || 0;
    const u = d.uv || 0;
    const h = d.humidity || 0;
    const t = d.tempf || 0;
    const dew = d.dewPoint ?? d.dewpoint ?? d.dewpointf;
    const dewDiff = typeof dew === "number" ? Math.abs(t - dew) : null;

    if (r > 0.1) return "rain";
    if (t < 32 && h > 80 && r > 0) return "snow";
    if (s === 0 && u === 0 && h > 98 && dewDiff !== null && dewDiff < 2) return "fog";
    return null;
  },

  // Fallback heuristic when neither the gauge nor Tempest's own current condition is available
  // (for example while the forecast request is failing). Solar radiation is only meaningful
  // during the day, so at night humidity is used as a rough cloud/clear proxy.
  _heuristicCondition(d) {
    const isDay = this._isDay(d);
    const s = d?.solarradiation || 0;
    const u = d?.uv || 0;
    const h = d?.humidity || 0;

    if (isDay) {
      if (s > 200 && u > 1) return "clear";
      if (s > 100 && h < 80) return "partly_cloudy";
      return "cloud";
    }

    return h > 90 ? "cloud" : "clear";
  },

  _currentCondition(d) {
    if (!d) return "partly_cloudy";

    // Measured precipitation/fog wins first, then the sky as measured by the solar sensor, then
    // WeatherFlow's own current condition (already mapped to an animation key by the helper),
    // then the solar/humidity heuristic.
    const measured = this._measuredCondition(d);
    if (measured) return measured;
    // The station's solar sensor beats Tempest's model for the SKY (clear / partly cloudy /
    // cloudy) - the model's icon can say sunny under a solid overcast. Precipitation and fog
    // from the model are kept.
    const skyTypes = ["clear", "partly_cloudy", "cloud"];
    if (d.skyCondition && (!d.condition || skyTypes.includes(d.condition))) return d.skyCondition;
    if (d.condition) return d.condition;
    return this._heuristicCondition(d);
  },

  // Static (non-Lottie) icon class for a condition - used whenever enableLottie is false, e.g.
  // on the Pi's default performance profile.
  _staticIconClass(cond, isDay) {
    const map = {
      clear: isDay ? "fa-sun" : "fa-moon",
      partly_cloudy: isDay ? "fa-cloud-sun" : "fa-cloud-moon",
      cloud: "fa-cloud",
      rain: "fa-cloud-rain",
      thunderstorm: "fa-bolt",
      snow: "fa-snowflake",
      fog: "fa-smog",
      sleet: "fa-cloud-meatball",
      freezing_rain: "fa-cloud-meatball"
    };
    return map[cond] || (isDay ? "fa-cloud-sun" : "fa-cloud-moon");
  },

  _extractPressure(d) {
    const rel = d?.baromrelin ?? d?.baromabsin;
    if (rel === undefined || rel === null) return null;
    const isMetric = this.config.units === "metric";
    const value = isMetric ? rel * 33.8639 : rel;
    const unit = isMetric ? "hPa" : "inHg";
    return { value, unit, rawInHg: rel };
  },

  // Fallback trend from consecutive readings; WeatherFlow's own pressure_trend (data.pressureTrend)
  // is preferred when present.
  _updatePressureTrend(currentRawInHg) {
    if (currentRawInHg === undefined || currentRawInHg === null) return;
    const prev = this.lastPressure;
    if (prev?.value !== undefined && prev?.value !== null) {
      const delta = currentRawInHg - prev.value;
      const threshold = this.config.pressureTrendThreshold || 0.01; // inHg
      let trend = "steady";
      if (delta > threshold) trend = "rising";
      else if (delta < -threshold) trend = "falling";
      this.pressureTrend = { trend, delta };
    }
    this.lastPressure = { value: currentRawInHg, ts: Date.now() };
  },

  /* ---------- day mode ---------- */

  _dayOrdinal(d) {
    return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  },

  // true = light, false = dark, null = leave it to the theme (dayMode "none").
  // "auto" uses the station's own sunrise/sunset; times up to 3 days old are moved to today.
  _computeIsDay(now) {
    const mode = String(this.config.dayMode || "none").toLowerCase();
    if (mode === "day") return true;
    if (mode === "night") return false;
    if (mode !== "auto") return null;
    const d = this.weatherData;
    const rise = d && d.sunrise ? new Date(d.sunrise) : null;
    const set = d && d.sunset ? new Date(d.sunset) : null;
    if (rise && set && !isNaN(rise) && !isNaN(set) && set > rise) {
      const shift = this._dayOrdinal(now) - this._dayOrdinal(rise);
      if (shift >= 0 && shift <= 3) {
        const move = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate() + shift, x.getHours(), x.getMinutes(), x.getSeconds());
        return now >= move(rise) && now < move(set);
      }
    }
    const mins = (hhmm) => {
      const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
      return m ? +m[1] * 60 + +m[2] : null;
    };
    const start = mins(this.config.dayStart) ?? 420;
    const end = mins(this.config.dayEnd) ?? 1140;
    const t = now.getHours() * 60 + now.getMinutes();
    return start <= end ? t >= start && t < end : t >= start || t < end;
  },

  // Flip the live card (and the lightning banner) without a re-render.
  _updateDayMode() {
    const isDay = this._computeIsDay(new Date());
    if (isDay === this.isDay) return;
    this.isDay = isDay;
    for (const el of [this.cardEl, this.lightningAlertEl]) {
      if (!el || !el.classList) continue;
      if (isDay) el.classList.add("gt-light");
      else el.classList.remove("gt-light");
    }
  },

  _isDay(d) {
    if (!d || !d.sunrise || !d.sunset) return true;
    const now = new Date();
    return now >= new Date(d.sunrise) && now <= new Date(d.sunset);
  },

  _broadcastCurrentConditions(data) {
    if (!data) return;
    const tempF = typeof data.tempf === "number" ? data.tempf : null;
    const temperature = tempF !== null ? this._temp(tempF) : null;
    const condKey = this._currentCondition(data) || "partly_cloudy";
    const conditionRaw =
      data.weather || data.conditions || data.icon || condKey || "";
    const condition = `${conditionRaw}`.replace(/[_]+/g, " ").trim();
    const isDaytime = this._isDay(data);
    const payload = {
      temperature,
      condition,
      conditionCode: data.weatherCode ?? data.iconCode ?? undefined,
      aqi: data.aqi,
      uv: data.uv,
      sunrise: data.sunrise,
      sunset: data.sunset,
      isDaytime,
      lottie: this.enableLottie
        ? this._resolveAnimationFile(condKey, isDaytime)
        : null
    };

    this.sendNotification(this.config.weatherNotification || "AMBIENT_WEATHER_DATA", payload);
  },

  _resolveAnimationFile(cond, isDay) {
    const animations = this.config.animations || {};
    const preferred = animations[cond] ||
      animations.default || {
        day: "partly-cloudy-day.json",
        night: "partly-cloudy-night.json"
      };
    const pickVariant = (entry) => {
      if (!entry) return null;
      if (typeof entry === "string") return entry;
      if (typeof entry === "object") {
        const variant = isDay ? entry.day : entry.night;
        return variant || entry.day || entry.night || null;
      }
      return null;
    };

    let candidate = pickVariant(preferred) || pickVariant(animations.default);
    const hasDayMarker =
      candidate &&
      (/_isDay\.json$/i.test(candidate) || /-day\.json$/i.test(candidate));
    const hasNightMarker = candidate && /night/i.test(candidate);

    if (isDay) {
      if (!candidate) candidate = `${cond}_isDay.json`;
      else if (!hasDayMarker && !hasNightMarker)
        candidate = candidate.replace(/\.json$/i, "_isDay.json");
      else if (hasNightMarker)
        candidate = candidate
          .replace(/night/i, "day")
          .replace(/\.json$/i, "_isDay.json");
    } else {
      if (!candidate) candidate = `${cond}-night.json`;
      else if (!hasNightMarker) {
        if (
          /-day\.json$/i.test(candidate) ||
          /_isDay\.json$/i.test(candidate)
        ) {
          candidate = candidate
            .replace(/-day\.json$/i, "-night.json")
            .replace(/_isDay\.json$/i, "-night.json");
        } else {
          candidate = candidate.replace(/\.json$/i, "-night.json");
        }
      }
    }

    if (!candidate)
      return isDay ? "partly-cloudy-day.json" : "partly-cloudy-night.json";
    return candidate;
  },

  // ---- Lightning ----------------------------------------------------------------------------
  //
  // The helper reports lightning_day / lightning_hour (strike counts) and, once a strike has been
  // logged, lightning_time (last strike, epoch ms) and lightning_distance (miles). A new strike is
  // a lightning_day increase or a newer lightning_time than the previous packet.

  _num(v) {
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  },

  // Validates the lightning options once; a bad value logs a warning and falls back to its default.
  _normalizeLightningConfig(cfg) {
    const warn = (key, value, used) =>
      Log.warn(`[${this.name}] Invalid ${key}: ${JSON.stringify(value)}; using ${JSON.stringify(used)}`);
    const number = (key, def, min) => {
      const raw = cfg[key];
      if (raw === undefined) return def;
      const n = this._num(raw);
      if (n === null || n < min) {
        warn(key, raw, def);
        return def;
      }
      return n;
    };
    const bool = (key, def) => {
      const raw = cfg[key];
      if (raw === undefined) return def;
      if (raw === true || raw === "true") return true;
      if (raw === false || raw === "false") return false;
      warn(key, raw, def);
      return def;
    };
    let show = cfg.showLightning;
    if (show === true) show = "always";
    else if (show === false) show = "never";
    else if (typeof show === "string") show = show.trim().toLowerCase();
    if (!["always", "auto", "never"].includes(show)) {
      if (show !== undefined) warn("showLightning", cfg.showLightning, "always");
      show = "always";
    }
    let position = typeof cfg.lightningAlertPosition === "string"
      ? cfg.lightningAlertPosition.trim().toLowerCase()
      : cfg.lightningAlertPosition;
    if (position !== "top" && position !== "bottom") {
      if (position !== undefined) warn("lightningAlertPosition", cfg.lightningAlertPosition, "bottom");
      position = "bottom";
    }
    return {
      show,
      alert: bool("lightningAlert", true),
      durationMs: number("lightningAlertDuration", 60, 5) * 1000,
      cooldownMs: number("lightningAlertCooldown", 10, 0) * 60 * 1000,
      activeMs: number("lightningActiveMinutes", 30, 1) * 60 * 1000,
      dangerDistance: number("lightningDangerDistance", 6, 0), // 0 disables the urgent style
      position
    };
  },

  // "Now" on the station's clock: lightning_time comes from the station, so its age is measured
  // against the packet's dateutc (advanced by the time since that packet arrived), not the Pi's
  // clock. Without dateutc the local clock is used.
  _stationNow(d) {
    const stamp = this._lightningTimeMs(d?.dateutc);
    if (stamp === null) return Date.now();
    const since = this.lastUpdate ? Math.max(0, Date.now() - this.lastUpdate) : 0;
    return stamp + since;
  },

  // lightning_time as epoch ms. Also accepts epoch seconds and ISO strings.
  _lightningTimeMs(v) {
    const n = this._num(v);
    if (n !== null) return n > 0 ? (n < 1e12 ? n * 1000 : n) : null;
    if (typeof v === "string") {
      const parsed = Date.parse(v);
      return Number.isNaN(parsed) ? null : parsed;
    }
    return null;
  },

  // Distance in the display unit: { value, unit } or null.
  _lightningDistance(d) {
    const mi = this._num(d?.lightning_distance);
    if (mi === null || mi < 0) return null;
    return this.config.units === "metric"
      ? { value: mi * 1.609344, unit: "km" }
      : { value: mi, unit: "mi" };
  },

  // True while a strike is recent. Age is measured on the station's clock (see _stationNow), and a
  // timestamp slightly ahead of that clock (up to 15 min) counts as brand new rather than being
  // rejected.
  _lightningActive(timeMs, now = Date.now()) {
    if (timeMs === null) return false;
    // More than 15 min ahead of the station's own clock is corrupt data, not a fresh strike.
    if (timeMs - now > 15 * 60 * 1000) return false;
    return Math.max(0, now - timeMs) < this.lightningCfg.activeMs;
  },

  _formatStrikeTime(ms) {
    if (ms === null) return "";
    const t = new Date(ms);
    const time = t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (t.toDateString() === new Date().toDateString()) return time;
    return `${t.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
  },

  // Called for every data packet before rendering.
  _trackLightning(d) {
    const st = this.lightningState;
    const day = this._num(d?.lightning_day);
    const time = this._lightningTimeMs(d?.lightning_time);
    if (!st.baselined) {
      st.baselined = true;
      st.day = day;
      st.time = time;
      return;
    }
    // lightning_day resets at local midnight; a lower count is a new day, not a strike.
    const dayRose = day !== null && st.day !== null && day > st.day;
    const ref = this._stationNow(d);
    // More than 15 min ahead of the station clock is corrupt: it is neither stored nor reported,
    // and only a day-count rise can make the packet a strike.
    const future = time !== null && time - ref > 15 * 60 * 1000;
    const timeAdvanced = time !== null && !future && (st.time === null || time > st.time);
    if (day !== null) st.day = day;
    if (timeAdvanced) st.time = time;
    if (!dayRose && !timeAdvanced) return;
    // A timestamp that advanced to a value that is already old is a replay of strikes missed
    // during a gap (Wi-Fi drop, reconnect), not a live strike - even though the day count usually
    // rose during that gap too. A day-count rise without a usable new timestamp is a strike whose
    // time is not known yet, so no time is reported with it.
    if (timeAdvanced && !this._lightningActive(time, ref)) return;
    this._onLightningStrike(d, timeAdvanced ? time : null);
  },

  _onLightningStrike(d, time) {
    const cfg = this.lightningCfg;
    const dist = this._lightningDistance(d);
    this.sendNotification(this.config.lightningNotification || "AMBIENT_LIGHTNING", {
      time: time !== null ? new Date(time).toISOString() : null,
      distance: dist ? Math.round(dist.value * 10) / 10 : null,
      unit: dist ? dist.unit : null,
      strikesHour: this._num(d?.lightning_hour),
      strikesDay: this._num(d?.lightning_day)
    });
    if (!cfg.alert) return;

    const showing = !!this.lightningAlertEl && !this.lightningRemoveTimer;
    const close = !!dist && cfg.dangerDistance > 0 && dist.value <= cfg.dangerDistance;
    // An urgent banner stays urgent for its lifetime: a farther strike seconds later only
    // refreshes the details.
    const danger = close || (showing && this.lastLightningAlertDanger);
    // While the banner is up every strike refreshes it. Once it has closed, the cooldown stops a
    // storm from reopening it on every packet. A close strike after a non-urgent banner skips
    // the cooldown; after an urgent one it waits like any other strike.
    const escalated = close && !this.lastLightningAlertDanger;
    if (!showing && !escalated && Date.now() - this.lastLightningAlertEnd < cfg.cooldownMs) return;
    this._showLightningAlert(d, time, dist, danger);
  },

  // The banner lives on document.body, not in getDom(): MMM-pages hides this module on other
  // pages, and the alert must show on every page. It is a single element reused per strike.
  _showLightningAlert(d, time, dist, danger) {
    if (typeof document === "undefined" || !document.body) return;
    if (this.lightningRemoveTimer) {
      clearTimeout(this.lightningRemoveTimer);
      this.lightningRemoveTimer = null;
    }
    let el = this.lightningAlertEl;
    const isNew = !el;
    if (isNew) {
      el = document.createElement("div");
      el.setAttribute("role", "alert");
      document.body.appendChild(el);
      this.lightningAlertEl = el;
    }
    const classes = ["gt-lightning-alert", `gt-lightning-alert-${this.lightningCfg.position}`];
    if (danger) classes.push("gt-lightning-danger");
    if (this.reduceMotion) classes.push("gt-lightning-reduced");
    if (this.isDay) classes.push("gt-light");
    else if (isNew) classes.push("gt-lightning-enter");
    el.className = classes.join(" ");

    const details = [];
    if (dist) details.push(`${dist.value.toFixed(1)} ${dist.unit} away`);
    if (time !== null) details.push(this._formatStrikeTime(time));
    const headline = danger ? "Lightning strike nearby" : "Lightning strike detected";
    el.innerHTML = `
      <i class="fa fa-bolt gt-lightning-alert-icon" aria-hidden="true"></i>
      <div class="gt-lightning-alert-text">
        <div class="gt-lightning-alert-title">${this._esc(headline)}</div>
        ${details.length ? `<div class="gt-lightning-alert-detail">${this._esc(details.join(" · "))}</div>` : ""}
      </div>`;
    this.lastLightningAlertDanger = danger;

    if (this.lightningAlertTimer) clearTimeout(this.lightningAlertTimer);
    this.lightningAlertTimer = setTimeout(() => this._hideLightningAlert(), this.lightningCfg.durationMs);
  },

  _hideLightningAlert() {
    if (this.lightningAlertTimer) {
      clearTimeout(this.lightningAlertTimer);
      this.lightningAlertTimer = null;
    }
    const el = this.lightningAlertEl;
    if (!el || this.lightningRemoveTimer) return;
    this.lastLightningAlertEnd = Date.now();
    el.classList.add("gt-lightning-leave");
    // Matches the CSS fade-out (immediate under reduced motion); then the element is removed
    // entirely, so no hidden node is left behind.
    this.lightningRemoveTimer = setTimeout(() => {
      this.lightningRemoveTimer = null;
      if (el.parentNode) el.parentNode.removeChild(el);
      if (this.lightningAlertEl === el) this.lightningAlertEl = null;
    }, this.reduceMotion ? 0 : 600);
  },

  // Tile row: icon, strikes today / last hour, and the last strike's time and distance.
  _lightningRow(d) {
    const mode = this.lightningCfg.show;
    if (mode === "never") return null;
    const day = this._num(d?.lightning_day);
    if (day === null) return null; // no lightning data
    if (mode === "auto" && !(day > 0)) return null;
    const time = this._lightningTimeMs(d?.lightning_time);
    const dist = this._lightningDistance(d);

    const row = document.createElement("div");
    const active = this._lightningActive(time, this._stationNow(d));
    row.className = `metric-item gt-lightning${active ? " gt-lightning-active" : ""}`;
    const last = [];
    if (time !== null) last.push(`Last ${this._formatStrikeTime(time)}`);
    if (dist) last.push(`${dist.value.toFixed(1)} ${dist.unit}`);
    // Only when nothing at all is recorded: with counts above zero the time/distance fields can
    // simply arrive a packet later, so the second line is left out until they do.
    if (!last.length && !(day > 0)) last.push("No strikes logged");
    row.innerHTML = `<i class="fa fa-bolt"></i>
      <div class="gt-lightning-text">
        <div>Lightning: ${this._esc(day ?? 0)} ${day === 1 ? "strike" : "strikes"} today</div>
        ${last.length ? `<div class="gt-lightning-last">${this._esc(last.join(" · "))}</div>` : ""}
      </div>`;
    return row;
  },

  // ---- Lottie lifecycle -------------------------------------------------------------------
  //
  // getDom() builds a brand-new DOM tree on every render while MagicMirror keeps the previous
  // tree attached for the fade-out, and MagicMirror may even skip the swap entirely when the new
  // markup equals the old. So containers are never looked up by id, and players from the previous
  // render are NOT destroyed in getDom(): they keep running on the visible tree until their
  // container is actually detached, at which point _startAnimations() reaps them. Each render
  // registers the exact container elements it created (this.pendingAnims); a player is created
  // only once such a container is connected. renderGen invalidates timers from older renders.
  // this.lottieInstances holds { player, container } for every live player.

  _clearAnimTimer() {
    if (this.animTimer) {
      clearTimeout(this.animTimer);
      this.animTimer = null;
    }
  },

  _destroyPlayer(entry) {
    try {
      entry.player.destroy();
    } catch (err) {
      Log.warn(`[${this.name}] Failed to destroy lottie player:`, err);
    }
  },

  // Destroys players whose container is no longer in the document (the swapped-out tree).
  _reapDetachedAnimations() {
    this.lottieInstances = (this.lottieInstances || []).filter((entry) => {
      if (entry.container.isConnected) return true;
      this._destroyPlayer(entry);
      return false;
    });
  },

  // Starts a new render generation: drops the previous registrations and timer. Live players are
  // left alone (see above).
  _beginRender() {
    this.renderGen = (this.renderGen || 0) + 1;
    this._clearAnimTimer();
    this.pendingAnims = [];
  },

  // Registers a container created by the current getDom() pass; the player starts later.
  _registerAnimation(container, animationFile) {
    if (!this.enableLottie || !animationFile || !container) return;
    this.pendingAnims.push({ container, file: animationFile, player: null });
  },

  // Creates players for registered containers that are now attached to the document and reaps
  // players on detached containers. Items whose container is not attached yet (new DOM still
  // waiting for the old DOM to fade out) are retried on a short timer, bounded by `attempts`.
  // Players are only created/resumed while the module is not suspended.
  _startAnimations(attempts = 50) {
    this._clearAnimTimer();
    if (!this.enableLottie) return;
    this._reapDetachedAnimations();
    // MM sets hidden=false when a show starts but calls resume() only when its fade ends; a
    // data render inside that window clears MM's shared timer and resume() never comes. A
    // module that MM reports visible is not suspended.
    if (this.suspended && this.hidden === false) this.suspended = false;
    if (this.suspended) return;
    const gen = this.renderGen;
    let waiting = false;
    this.pendingAnims.forEach((item) => {
      if (item.player) return;
      if (!item.container.isConnected) {
        waiting = true;
        return;
      }
      let player;
      try {
        player = lottie.loadAnimation({
          container: item.container,
          renderer: "svg",
          loop: true,
          autoplay: true,
          path: this.file(`animations/${item.file}`)
        });
      } catch (err) {
        Log.warn(`[${this.name}] Failed to start lottie animation ${item.file}:`, err);
        item.player = { destroy() {}, play() {}, pause() {} }; // do not retry a failing file
        return;
      }
      item.player = player;
      this.lottieInstances.push({ player, container: item.container });
    });
    // Every surviving player is on a connected container (detached ones were reaped above), so
    // play all of them, including previous-render players left on screen by a skipped/dropped
    // swap while the module was suspended.
    this.lottieInstances.forEach((entry) => {
      if (typeof entry.player.play === "function") entry.player.play();
    });
    // Players from a previous render that is still attached are reaped once it is swapped out.
    const staleLeft = this.lottieInstances.some(
      (entry) => !this.pendingAnims.some((item) => item.player === entry.player)
    );
    if ((waiting || staleLeft) && attempts > 0) {
      this.animTimer = setTimeout(() => {
        this.animTimer = null;
        if (gen !== this.renderGen) return;
        this._startAnimations(attempts - 1);
      }, 100);
    } else if (waiting && !this.lottieInstances.length) {
      // Not a failure while the previous tree is still live with players (swap skipped/dropped).
      Log.warn(`[${this.name}] Gave up waiting for weather icon containers to attach`);
    }
  },

  _pauseAnimations() {
    this._clearAnimTimer();
    (this.lottieInstances || []).forEach((entry) => {
      if (typeof entry.player.pause === "function") entry.player.pause();
    });
  },

  // Called by MagicMirror when the module is hidden (e.g. MMM-pages rotation). The helper keeps
  // its connection open so lightning alerts still work while the card is hidden.
  suspend() {
    this.suspended = true;
    this._hideForecastPopup();
    this._pauseAnimations();
  },

  resume() {
    this.suspended = false;
    this._startAnimations();
  },

  // One forecast day tile (name, high/low, icon, conditions, chance of rain). Shared by the card's
  // panel and the 7-day popup so the two always look the same. The popup passes useLottie=false:
  // its tiles live on document.body, outside the card's animation lifecycle.
  _forecastTile(day, idx, useLottie, showWind = false) {
    const dayName = day?.date
      ? new Date(day.date).toLocaleDateString([], { weekday: "short" })
      : "";
    const hi =
      typeof day?.high === "number" ? day.high.toFixed(0) : "-";
    const lo =
      typeof day?.low === "number" ? day.low.toFixed(0) : "-";
    const phrase = day?.phrase || "";
    // node_helper already derives `cond` from the Tempest icon for every forecast item.
    const dayCond = day?.cond || "partly_cloudy";
    const dayIsDay = day?.isDaytime !== false;

    const dayEl = document.createElement("div");
    dayEl.className = "forecast-day";
    const nameEl = document.createElement("div");
    nameEl.className = "forecast-name";
    nameEl.textContent = dayName;
    const tempsEl = document.createElement("div");
    tempsEl.className = "forecast-temps";
    const hiEl = document.createElement("span");
    hiEl.className = "hi";
    hiEl.textContent = `${hi}°`;
    const loEl = document.createElement("span");
    loEl.className = "lo";
    loEl.textContent = `${lo}°`;
    tempsEl.appendChild(hiEl);
    tempsEl.appendChild(loEl);
    const iconEl = document.createElement("div");
    iconEl.className = "forecast-icon";
    if (useLottie) {
      iconEl.id = `${this.identifier}-forecast-anim-${idx}`;
      this._registerAnimation(iconEl, this._resolveAnimationFile(dayCond, dayIsDay));
    } else {
      const staticIcon = document.createElement("i");
      staticIcon.className = `fa ${this._staticIconClass(dayCond, dayIsDay)} forecast-static-icon`;
      iconEl.appendChild(staticIcon);
    }
    const textEl = document.createElement("div");
    textEl.className = "forecast-text";
    textEl.textContent = phrase;
    dayEl.appendChild(nameEl);
    dayEl.appendChild(tempsEl);
    dayEl.appendChild(iconEl);
    dayEl.appendChild(textEl);
    if (this.config.showForecastPrecip && typeof day?.precip === "number") {
      const precipEl = document.createElement("div");
      precipEl.className = "forecast-precip";
      precipEl.textContent = `${Math.round(day.precip)}%`;
      dayEl.appendChild(precipEl);
    }
    // Prevailing wind (popup only): where it blows from and the day's average speed.
    if (showWind && this.config.showForecastWind && typeof day?.windAvgMph === "number") {
      const speed = this._windSpeed(day.windAvgMph);
      const dir = typeof day.windDir === "number" ? `${this._windDirText(day.windDir)} ` : "";
      const windEl = document.createElement("div");
      windEl.className = "forecast-wind";
      // The arrow points the way the wind is blowing (away from the compass direction it comes
      // from); with no clear direction it falls back to a plain wind icon.
      const icon = typeof day.windDir === "number"
        ? `<i class="fa fa-arrow-up forecast-wind-dir" style="transform: rotate(${Math.round(day.windDir + 180) % 360}deg)"></i>`
        : '<i class="fa fa-wind"></i>';
      windEl.innerHTML = `${icon} ${this._esc(dir)}${this._esc(speed.toFixed(0))} ${this._esc(this._windUnit())}`;
      dayEl.appendChild(windEl);
    }
    return dayEl;
  },

  // ---- 7-day forecast popup ---------------------------------------------------------------
  //
  // A full-screen overlay on document.body (like the lightning banner, so it sits above every
  // module). A tap or click anywhere - including on the popup itself - closes it, as does Escape
  // and the forecastPopupSeconds timeout. It listens for "click", not "pointerdown": the closing
  // tap then stays on the overlay and cannot fall through onto the forecast panel underneath.
  _showForecastPopup() {
    const items = (this.forecast || []).slice(0, 7);
    if (!items.length) return;
    this._hideForecastPopup();

    const classes = ["gt-popup-overlay"];
    // Light like the card: dayMode decides, or a theme's body.mm-day when dayMode leaves it open.
    const light = this.isDay === true || (this.isDay == null && document.body.classList.contains("mm-day"));
    if (light) classes.push("gt-light");
    if (this.reduceMotion || !this.enableLottie) classes.push("gt-reduced");
    const overlay = document.createElement("div");
    overlay.className = classes.join(" ");
    const { scale, cols } = this._popupLayout();
    overlay.style.setProperty("--gt-ps", String(scale));
    overlay.style.setProperty("--gt-cols", String(cols));
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", `${items.length}-day forecast`);

    const card = document.createElement("div");
    card.className = "gt-popup-card";
    // Same chrome as the MMM-GlassClock popups: centered bold title, round close button top right.
    const head = document.createElement("div");
    head.className = "gt-popup-head";
    const title = document.createElement("div");
    title.className = "gt-popup-title";
    title.textContent = `${items.length}-Day Forecast`;
    head.appendChild(title);
    if (this.config.title) {
      const where = document.createElement("div");
      where.className = "gt-popup-where";
      where.textContent = this.config.title;
      head.appendChild(where);
    }
    card.appendChild(head);

    const close = document.createElement("button");
    close.type = "button";
    close.className = "gt-popup-close";
    close.setAttribute("aria-label", "Close");
    close.innerHTML = '<i class="fa fa-xmark"></i>';
    card.appendChild(close);

    const grid = document.createElement("div");
    grid.className = "gt-popup-grid";
    items.forEach((day, idx) => grid.appendChild(this._forecastTile(day, idx, false, true)));
    card.appendChild(grid);
    overlay.appendChild(card);

    overlay.addEventListener("click", () => this._hideForecastPopup());
    card.addEventListener("click", (e) => e.stopPropagation());
    close.addEventListener("click", () => this._hideForecastPopup());
    this._popupKeyHandler = (e) => {
      if (e.key === "Escape") this._hideForecastPopup();
    };
    document.addEventListener("keydown", this._popupKeyHandler);
    document.body.appendChild(overlay);
    this.forecastPopupEl = overlay;

    const secs = Number(this.config.forecastPopupSeconds);
    if (Number.isFinite(secs) && secs > 0) {
      this.forecastPopupTimer = setTimeout(() => this._hideForecastPopup(), secs * 1000);
    }
  },

  // Popup size: forecastPopupScale, shrunk so the seven tiles fit the screen. On a very narrow
  // screen it switches to two rows (4 + 3 tiles) instead of getting too small to read.
  _popupLayout() {
    const want = Math.min(3, Math.max(0.5, Number(this.config.forecastPopupScale) || 2));
    const hasWin = typeof window !== "undefined" && window;
    const vw = (hasWin && window.innerWidth) || 1920;
    const vh = (hasWin && window.innerHeight) || 1080;
    // The tiles scale; the card's chrome (padding, title, close button) is fixed like GlassClock's.
    // At scale 1 the tiles are 840 wide and ~245 tall in one row (430 x 506 in two rows).
    const availW = vw * 0.94 - 68;
    const availH = vh * 0.94 - 170;
    const fit = (cols) => Math.min(want, availW / (cols === 7 ? 840 : 430), availH / (cols === 7 ? 245 : 506));
    const one = fit(7);
    if (one >= 0.8) return { scale: Math.round(one * 100) / 100, cols: 7 };
    return { scale: Math.max(0.6, Math.round(fit(4) * 100) / 100), cols: 4 };
  },

  _hideForecastPopup() {
    if (this.forecastPopupTimer) {
      clearTimeout(this.forecastPopupTimer);
      this.forecastPopupTimer = null;
    }
    if (this._popupKeyHandler) {
      document.removeEventListener("keydown", this._popupKeyHandler);
      this._popupKeyHandler = null;
    }
    const el = this.forecastPopupEl;
    this.forecastPopupEl = null;
    if (el && el.parentNode) el.parentNode.removeChild(el);
  },

  _uvAnimationFile(uvValue) {
    if (uvValue === undefined || uvValue === null) return null;
    const level = Math.min(11, Math.max(1, Math.round(uvValue)));
    return `uv-index-${level}.json`;
  },

  _resolvePerformanceProfile() {
    const requested = (this.config.performanceProfile || "auto").toLowerCase();
    if (requested === "pi" || requested === "full") return requested;
    const ua =
      typeof navigator !== "undefined" && navigator.userAgent ? navigator.userAgent : "";
    const isPi =
      ua.includes("raspberry") ||
      ua.includes("armv7") ||
      ua.includes("aarch64") ||
      ua.includes("linux arm");
    return isPi ? "pi" : "full";
  },

  _shouldUseLottie() {
    const profile = (this.config.performanceProfile || "auto").toLowerCase();
    const forceReduce =
      this.config.reduceMotion === true ||
      profile === "pi" ||
      (typeof window !== "undefined" &&
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    return this.config.animateIcons && !forceReduce;
  },

  // ---- window layout ----------------------------------------------------------------------
  //
  // A picture of the day's weather as seen through a window, with the temperature on a liquid
  // glass plate (reading, temperature trend graph, feels-like, chance of rain), humidity and the
  // day's forecast under it, a row of station readings and the forecast days.

  _isWindowLayout() {
    return String(this.config.layout || "classic").toLowerCase() === "window";
  },

  // Scene pictures ship for these conditions; the rest map to the nearest one.
  _sceneCondition(cond) {
    const map = {
      clear: "clear",
      partly_cloudy: "partly_cloudy",
      cloud: "cloud",
      rain: "rain",
      thunderstorm: "thunderstorm",
      fog: "fog",
      snow: "snow",
      sleet: "snow",
      freezing_rain: "snow"
    };
    return map[cond] || "partly_cloudy";
  },

  // The picture follows the forecast for the day the card describes (today's by day, tomorrow's
  // after sunset - the same day as the forecast text under it). Only without a forecast does it
  // fall back to the current sky. windowScene: "current" shows the weather right now instead:
  // rain, snow or fog the station is measuring, then the solar sensor's sky, then Tempest's.
  _windowScene(d, isDay) {
    let cond = null;
    if (String(this.config.windowScene || "forecast").toLowerCase() !== "current") {
      const fc = this._windowForecastDay(isDay);
      cond = fc && fc.day && fc.day.cond;
    } else {
      cond = this._measuredCondition(d);
    }
    if (!cond) cond = this._currentCondition(d);
    return this._sceneCondition(cond);
  },

  // Today's forecast until the evening, tomorrow's after sunset. Before sunrise it is still
  // "today" (the sun being down is not enough: at 6:40 AM tomorrow's forecast would be wrong), so
  // tomorrow is shown only when the sun is down AND it is past midday on the station's day. The
  // station's day starts at each forecast item's date (its local midnight), which also keeps
  // "today" right if the forecast is a little stale across midnight.
  _windowForecastDay(isDay, now = Date.now()) {
    const days = this.forecast || [];
    if (!days.length) return null;
    let today = 0;
    days.forEach((day, i) => {
      const start = Date.parse(day && day.date);
      if (!Number.isNaN(start) && start <= now) today = i;
    });
    const start = Date.parse(days[today] && days[today].date);
    const pastMidday = Number.isNaN(start) ? new Date(now).getHours() >= 12 : now >= start + 12 * 3600 * 1000;
    if (!isDay && pastMidday && days[today + 1]) return { day: days[today + 1], label: "Tomorrow" };
    return { day: days[today], label: "Today" };
  },

  _windowForecastText(day) {
    if (!day) return "";
    const parts = [];
    if (day.phrase) parts.push(`${day.phrase}.`);
    const hi = typeof day.high === "number" ? `${Math.round(day.high)}°` : null;
    const lo = typeof day.low === "number" ? `${Math.round(day.low)}°` : null;
    if (hi && lo) parts.push(`High ${hi}, low ${lo}.`);
    else if (hi) parts.push(`High ${hi}.`);
    if (typeof day.precip === "number") parts.push(`${Math.round(day.precip)}% chance of rain.`);
    return parts.join(" ");
  },

  // Polyline points for the trend graph, 180 x 24 units, oldest on the left.
  _trendSvg(points) {
    const pts = (Array.isArray(points) ? points : [])
      .map((p) => ({ t: Number(p && p.t), v: this._temp(p && p.f) }))
      .filter((p) => Number.isFinite(p.t) && typeof p.v === "number");
    if (pts.length < 2) return null;
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    if (!(t1 > t0)) return null;
    let lo = Math.min(...pts.map((p) => p.v));
    let hi = Math.max(...pts.map((p) => p.v));
    // A nearly flat day should look nearly flat, not like a cliff.
    const minSpan = this.config.units === "metric" ? 1 : 2;
    if (hi - lo < minSpan) {
      const mid = (hi + lo) / 2;
      lo = mid - minSpan / 2;
      hi = mid + minSpan / 2;
    }
    const xy = pts.map((p) => {
      const x = ((p.t - t0) / (t1 - t0)) * 174 + 2;
      const y = 21 - ((p.v - lo) / (hi - lo)) * 18;
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    });
    const end = xy[xy.length - 1];
    return `<svg class="gtw-trend" viewBox="0 0 180 24" aria-hidden="true">` +
      `<polyline points="${xy.map((p) => p.join(",")).join(" ")}"></polyline>` +
      `<circle cx="${end[0]}" cy="${end[1]}" r="3"></circle></svg>`;
  },

  _windowStats(d) {
    const out = [];
    const speed = this._windSpeed(d.windspeedmph);
    if (speed !== null) {
      const dir = typeof d.winddir === "number" ? `${this._windDirText(d.winddir)} ` : "";
      out.push(`<span><b>${this._esc(dir)}${Math.round(speed)}</b> ${this._windUnit()}</span>`);
    }
    const pressure = this._extractPressure(d);
    if (this.config.showBarometer && pressure) {
      const trend = d.pressureTrend || this.pressureTrend?.trend;
      const arrow = trend === "rising" ? " ↑" : trend === "falling" ? " ↓" : trend === "steady" ? " →" : "";
      const digits = pressure.unit === "hPa" ? 0 : 2;
      out.push(`<span><b>${pressure.value.toFixed(digits)}</b>${arrow}</span>`);
    }
    if (this.config.showUV && typeof d.uv === "number") {
      out.push(`<span>UV <b>${Math.round(d.uv)}</b></span>`);
    }
    if (this.config.showRainToday) {
      const rain = this._rainToday(d);
      if (rain) {
        const unit = rain.unit === "in" ? "″" : ` ${rain.unit}`;
        out.push(`<span><b>${rain.value.toFixed(rain.digits)}</b>${unit}</span>`);
      }
    }
    const mode = this.lightningCfg.show;
    const strikes = this._num(d.lightning_day);
    if (mode !== "never" && strikes !== null && (mode !== "auto" || strikes > 0)) {
      const active = this._lightningActive(this._lightningTimeMs(d.lightning_time), this._stationNow(d));
      out.push(`<span class="${active ? "gtw-strikes-active" : ""}"><b>${strikes}</b> ${strikes === 1 ? "strike" : "strikes"}</span>`);
    }
    return out.join("");
  },

  _windowForecastRows(items) {
    const his = items.map((x) => x.high).filter((v) => typeof v === "number");
    const los = items.map((x) => x.low).filter((v) => typeof v === "number");
    if (!his.length || !los.length) return "";
    const lo = Math.min(...los);
    const hi = Math.max(...his);
    const span = Math.max(1, hi - lo);
    return items.map((day, i) => {
      const name = i === 0 ? "Today" : day.date ? new Date(day.date).toLocaleDateString([], { weekday: "short" }) : "";
      const dlo = typeof day.low === "number" ? day.low : lo;
      const dhi = typeof day.high === "number" ? day.high : hi;
      const left = Math.round(((dlo - lo) / span) * 100);
      const width = Math.max(4, Math.round(((dhi - dlo) / span) * 100));
      const precip = this.config.showForecastPrecip && typeof day.precip === "number" ? `${Math.round(day.precip)}%` : "";
      return `<div class="gtw-fc-row">` +
        `<span class="gtw-fc-name">${this._esc(name)}</span>` +
        `<span class="gtw-fc-lo">${Math.round(dlo)}°</span>` +
        `<span class="gtw-fc-bar"><span style="left:${left}%;width:${width}%"></span></span>` +
        `<span class="gtw-fc-hi">${Math.round(dhi)}°</span>` +
        `<span class="gtw-fc-pop">${precip}</span></div>`;
    }).join("");
  },

  _buildWindowLayout(wrapper, d) {
    const isDay = this.isDay === true || this.isDay === false ? this.isDay : this._isDay(d);
    const scene = this._windowScene(d, isDay);
    const fc = this._windowForecastDay(isDay);
    const temp = this._temp(d.tempf);
    const feels = this._temp(d.feelsLike);
    const dew = this._temp(d.dewPoint);
    const obsTime = d.dateutc ? new Date(d.dateutc) : null;
    const timeText = obsTime && !isNaN(obsTime)
      ? obsTime.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "")
      : "";
    const status = this.offline
      ? `<span class="gtw-live gtw-offline"><span class="gtw-dot"></span>OFFLINE ${this._esc(timeText)}</span>`
      : `<span class="gtw-live"><span class="gtw-dot"></span>LIVE ${this._esc(timeText)}</span>`;
    const trend = this._trendSvg(d.tempTrend) || `<div class="gtw-trend-wait">Trend building…</div>`;
    const rainChance = fc && typeof fc.day.precip === "number" ? `Rain ${Math.round(fc.day.precip)}%` : "";

    const win = document.createElement("div");
    win.className = `gtw-window gtw-scene-${scene} gtw-${isDay ? "day" : "night"}`;
    let sun = "";
    if (this.config.showSunTimes && d.sunrise && d.sunset) {
      sun = `<div class="gtw-sun">↑ ${this._esc(this._formatTimeIso(d.sunrise))} · ↓ ${this._esc(this._formatTimeIso(d.sunset))}</div>`;
    }
    const badges = [];
    if (d.hourlyrainin > 0) badges.push(`<span class="gtw-badge gtw-badge-rain">RAIN DETECTED</span>`);
    if (this.lightningCfg.show !== "never" &&
        this._lightningActive(this._lightningTimeMs(d.lightning_time), this._stationNow(d))) {
      badges.push(`<span class="gtw-badge gtw-badge-lightning">LIGHTNING NEARBY</span>`);
    }
    win.innerHTML = `
      <img class="gtw-img" src="${this.file(`scenes/${scene}-${isDay ? "day" : "night"}.jpg`)}" alt="">
      ${this.config.title ? `<div class="gtw-loc">${this._esc(this.config.title)}</div>` : ""}
      ${sun}
      <div class="gtw-plate">
        <div class="gtw-shine"></div>
        <div class="gtw-plate-top"><span>OUTDOOR</span>${status}</div>
        <div class="gtw-temp">${temp !== null ? temp.toFixed(1) : "–"}°</div>
        ${trend}
        <div class="gtw-plate-bot"><span>${feels !== null ? `Feels ${Math.round(feels)}°` : ""}</span><span>${rainChance}</span></div>
      </div>
      ${badges.length ? `<div class="gtw-badges">${badges.join("")}</div>` : ""}`;
    wrapper.appendChild(win);

    const info = document.createElement("div");
    info.className = "gtw-info";
    const hum = typeof d.humidity === "number" ? `${Math.round(d.humidity)}%` : "–";
    info.innerHTML = `
      <div class="gtw-hum">
        <div class="gtw-hum-val">${hum}</div>
        <div class="gtw-hum-sub">humidity${dew !== null ? ` · dew ${Math.round(dew)}°` : ""}</div>
      </div>
      <div class="gtw-today">
        <div class="gtw-today-label">${fc ? this._esc(`${fc.label}${fc.day.phrase ? ` · ${fc.day.phrase}` : ""}`) : "Forecast"}</div>
        <div class="gtw-today-text">${fc ? this._esc(this._windowForecastText(fc.day)) : "Waiting for the forecast…"}</div>
      </div>`;
    wrapper.appendChild(info);

    const stats = this._windowStats(d);
    if (stats) {
      const row = document.createElement("div");
      row.className = "gtw-stats";
      row.innerHTML = stats;
      wrapper.appendChild(row);
    }

    const items = (this.forecast || []).slice(0, this._forecastDays());
    if (this.config.showForecast && items.length) {
      const fcEl = document.createElement("div");
      fcEl.className = "gtw-forecast";
      fcEl.innerHTML = this._windowForecastRows(items);
      if (this.config.forecastPopup) {
        fcEl.classList.add("forecast-interactive");
        fcEl.setAttribute("role", "button");
        fcEl.setAttribute("tabindex", "0");
        fcEl.setAttribute("aria-label", "Show the 7-day forecast");
        fcEl.addEventListener("click", () => this._showForecastPopup());
        fcEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            this._showForecastPopup();
          }
        });
      }
      wrapper.appendChild(fcEl);
    }
  },

  getDom() {
    // New render generation; old players stay alive until their (visible) tree is swapped out.
    this._beginRender();

    const wrapper = document.createElement("div");
    wrapper.className = "MMM-GlassTempest glass-card raised-edge";
    wrapper.style.minWidth = `${this.config.minWidth}px`;
    if (Number(this.config.maxHeight) > 0) {
      wrapper.style.setProperty("--gt-max-height", `${Number(this.config.maxHeight)}px`);
    }
    if (this.offline) wrapper.classList.add("offline");
    // Reduced motion / Pi profile: also stop the CSS shimmer and glow drift on the card background.
    if (this.reduceMotion) wrapper.classList.add("gt-reduced");
    if (this.isDay) wrapper.classList.add("gt-light");
    this.cardEl = wrapper;
    // The window layout puts the title inside the scene, so the card's title row is left out.
    const windowLayout = this._isWindowLayout() && this.loaded && !!this.weatherData;
    if (windowLayout) wrapper.classList.add("gt-window");

    if (this.config.title && !windowLayout) {
      const titleEl = document.createElement("div");
      titleEl.className = "gt-title";
      titleEl.textContent = this.config.title;
      wrapper.appendChild(titleEl);
    }

    // An error takes priority over the loading spinner - otherwise a bad token or device ID
    // leaves the card stuck on "Loading..." forever.
    if (this.error && !this.weatherData) {
      const errDiv = document.createElement("div");
      errDiv.className = "gt-error";
      const icon = document.createElement("i");
      icon.className = "fa fa-triangle-exclamation";
      const msg = document.createElement("div");
      msg.className = "gt-error-text";
      msg.textContent = this._errorMessage(this.error);
      errDiv.appendChild(icon);
      errDiv.appendChild(msg);
      wrapper.appendChild(errDiv);
      this._startAnimations(); // reaps players left on the outgoing tree
      return wrapper;
    }

    if (!this.loaded || !this.weatherData) {
      const loading = document.createElement("div");
      loading.className = "loading";
      const spinner = document.createElement("div");
      spinner.className = "spinner";
      const text = document.createElement("div");
      text.className = "loading-text";
      text.textContent = "Loading Tempest data…";
      loading.appendChild(spinner);
      loading.appendChild(text);
      wrapper.appendChild(loading);
      this._startAnimations();
      return wrapper;
    }

    const d = this.weatherData;
    if (windowLayout) {
      this._buildWindowLayout(wrapper, d);
      this._startAnimations(); // no players in this layout; reaps any from a classic render
      return wrapper;
    }
    const tempUnit = this.config.units === "metric" ? "C" : "F";
    const feelsConverted = this._temp(d.feelsLike);
    const feels = feelsConverted !== null
      ? `${feelsConverted.toFixed(1)}&deg;${tempUnit}`
      : "-";
    const pressure = this._extractPressure(d);
    const trend = d.pressureTrend || this.pressureTrend?.trend;
    const trendIcon =
      trend === "rising"
        ? "fa-arrow-up"
        : trend === "falling"
          ? "fa-arrow-down"
          : trend === "steady"
            ? "fa-arrows-h"
            : null;
    const trendText = trend
      ? ` (${trend.charAt(0).toUpperCase()}${trend.slice(1)})`
      : "";

    const cond = this._currentCondition(d);
    const isDay = this._isDay(d);

    // Main weather section
    const main = document.createElement("div");
    main.className = "main-content";

    // Left: Animation
    const left = document.createElement("div");
    left.className = "main-left";
    const animDiv = document.createElement("div");
    animDiv.id = `${this.identifier}-anim-weather`;
    animDiv.className = "anim-container";
    left.appendChild(animDiv);
    if (!this.enableLottie) {
      const icon = document.createElement("i");
      icon.className = `fa ${this._staticIconClass(cond, isDay)} static-icon`;
      animDiv.appendChild(icon);
    }

    // UV under main icon
    if (this.config.showUV && d.uv !== undefined) {
      const uvRow = document.createElement("div");
      uvRow.className = "uv-row";
      const uvLabel = document.createElement("span");
      uvLabel.className = "uv-label";
      uvLabel.textContent = "UV Index:";
      const uvIcon = document.createElement("div");
      uvIcon.id = `${this.identifier}-uv-anim`;
      uvIcon.className = "uv-icon";
      uvRow.appendChild(uvLabel);
      uvRow.appendChild(uvIcon);
      left.appendChild(uvRow);

      if (this.enableLottie) {
        const uvFile = this._uvAnimationFile(d.uv);
        if (uvFile) {
          this._registerAnimation(uvIcon, uvFile);
        }
      } else {
        // No Lottie: fall back to a plain numeric UV value instead of an empty icon box.
        uvIcon.classList.add("uv-static");
        uvIcon.textContent = Number(d.uv).toFixed(0);
      }
    }
    main.appendChild(left);

    // Right: temperature + extras
    const right = document.createElement("div");
    right.className = "main-right";
    const tempRow = document.createElement("div");
    tempRow.className = "temp-row";
    const tempConverted = this._temp(d.tempf);
    tempRow.innerHTML = `
      <div class="temp-value">${tempConverted !== null ? tempConverted.toFixed(1) : "-"}&deg;${tempUnit}</div>
      <div class="temp-feels">Feels like ${feels}</div>`;
    right.appendChild(tempRow);

    // Humidity & Wind
    const metrics = document.createElement("div");
    metrics.className = "metrics";
    const windConverted = this._windSpeed(d.windspeedmph);
    metrics.innerHTML = `
      <div class="metric-item"><i class="fa fa-tint"></i> Humidity: ${this._esc(d.humidity ?? "-")}%</div>
      <div class="metric-item">
        <span class="vane" style="transform: rotate(${Number(d.winddir) || 0}deg)">
          <i class="fa fa-location-arrow"></i>
        </span>
        Wind: ${this._esc(windConverted !== null ? windConverted.toFixed(1) : "-")} ${this._windUnit()} (${this._esc(this._windDirText(d.winddir || 0))})
      </div>`;
    if (this.config.showBarometer && pressure) {
      const pr = document.createElement("div");
      pr.className = "metric-item";
      const iconHtml = trendIcon ? `<i class="fa ${trendIcon}"></i> ` : "";
      pr.innerHTML = `${iconHtml}Pressure: ${this._esc(pressure.value.toFixed(2))} ${this._esc(pressure.unit)}${this._esc(trendText)}`;
      metrics.appendChild(pr);
    }
    if (this.config.showRainToday) {
      const rainToday = this._rainToday(d);
      const rr = document.createElement("div");
      rr.className = "metric-item gt-rain-today";
      rr.innerHTML = `<i class="fa fa-umbrella"></i> Rain today: ${this._esc(rainToday ? `${rainToday.value.toFixed(rainToday.digits)} ${rainToday.unit}` : "-")}`;
      metrics.appendChild(rr);
    }
    const lightningRow = this._lightningRow(d);
    if (lightningRow) metrics.appendChild(lightningRow);
    right.appendChild(metrics);

    // Sunrise / Sunset
    if (this.config.showSunTimes) {
      const sr = this._formatTimeIso(d.sunrise);
      const ss = this._formatTimeIso(d.sunset);
      const sunRow = document.createElement("div");
      sunRow.className = "sun-row";
      sunRow.innerHTML = `
        <div class="sun-item"><i class="fa fa-sun"></i> ${sr}</div>
        <div class="sun-item"><i class="fa fa-moon"></i> ${ss}</div>`;
      right.appendChild(sunRow);
    }

    main.appendChild(right);
    wrapper.appendChild(main);

    // Rain + Lightning Alerts
    const alerts = document.createElement("div");
    alerts.className = "weather-alerts";
    if (d.hourlyrainin > 0) {
      const rain = document.createElement("div");
      rain.className = "alert-badge alert-rain";
      rain.textContent = "RAIN DETECTED";
      alerts.appendChild(rain);
    }
    // Only while a strike is recent (lightning_time persists for days after the last one).
    if (this.lightningCfg.show !== "never" &&
        this._lightningActive(this._lightningTimeMs(d.lightning_time), this._stationNow(d))) {
      const lightning = document.createElement("div");
      lightning.className = "alert-badge alert-lightning";
      lightning.textContent = "LIGHTNING NEARBY";
      alerts.appendChild(lightning);
    }
    wrapper.appendChild(alerts);

    // Forecast (WeatherFlow Better Forecast)
    const forecastLimit = this._forecastDays();
    const forecastItems = (this.forecast || []).slice(0, forecastLimit);
    if (this.config.showForecast && forecastItems.length) {
      const fc = document.createElement("div");
      fc.className = "forecast";
      const fcTitle = document.createElement("div");
      fcTitle.className = "forecast-title";
      fcTitle.textContent = `${forecastLimit}-Day Forecast`;
      if (this.config.forecastPopup) {
        const more = document.createElement("i");
        more.className = "fa fa-angle-right forecast-chevron";
        more.setAttribute("aria-hidden", "true");
        fcTitle.appendChild(more);
        fc.classList.add("forecast-interactive");
        fc.setAttribute("role", "button");
        fc.setAttribute("tabindex", "0");
        fc.setAttribute("aria-label", "Show the 7-day forecast");
        fc.addEventListener("click", () => this._showForecastPopup());
        fc.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            this._showForecastPopup();
          }
        });
      }
      const grid = document.createElement("div");
      grid.className = "forecast-grid";
      forecastItems.forEach((day, idx) => {
        grid.appendChild(this._forecastTile(day, idx, this.enableLottie));
      });
      fc.appendChild(fcTitle);
      fc.appendChild(grid);
      wrapper.appendChild(fc);
    }

    // Footer (offline/last update)
    const footer = document.createElement("div");
    footer.className = "footer";
    const last = this.lastUpdate
      ? new Date(this.lastUpdate).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit"
        })
      : "—";
    footer.innerHTML = this.offline
      ? `<span class="offline-text"><i class="fa fa-triangle-exclamation"></i> Offline — last update: ${last}</span>`
      : `<span>Updated: ${last}</span>`;
    wrapper.appendChild(footer);

    // Main weather icon: bound to the exact container created above, not looked up by id.
    if (this.enableLottie) {
      const animFile =
        this._resolveAnimationFile(cond, isDay) ||
        this.config.animations?.default?.[isDay ? "day" : "night"];
      this._registerAnimation(animDiv, animFile);
      // Players start once MagicMirror has attached this tree (container.isConnected).
      this._startAnimations();
    }

    return wrapper;
  }
});
