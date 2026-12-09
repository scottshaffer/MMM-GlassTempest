# MMM-GlassTempest

A [MagicMirror²](https://magicmirror.builders) weather card for **WeatherFlow Tempest** owners: live
readings from your own station, the Tempest forecast, lightning alerts, and a liquid-glass look that
matches [MMM-GlassClock](https://github.com/scottshaffer/MMM-GlassClock) and
[MMM-GlassMonthlyCalendar](https://github.com/scottshaffer/MMM-GlassMonthlyCalendar). Dark at night,
light by day.

![Dark and day looks](screenshots/preview.jpg)

## What it shows

- Temperature, feels-like, humidity, wind, sea-level pressure and trend, UV, and rain so far today,
  updated about once a minute straight from your station
- Sunrise and sunset, and a 1 to 5 day forecast with chance of rain
- **Tap the forecast for a 7-day popup**
- Lightning strikes today, a "LIGHTNING NEARBY" badge, and a page-wide alert when a strike is detected
- Imperial or metric units, automatic reconnection, and a clear message when something is wrong

## Window layout

Set `layout: "window"` for a different card: a picture of the day's weather as if you were looking out
a window, with the temperature on a liquid-glass plate in front of it.

![Window layout by day and at night](screenshots/window.jpg)

- **The picture** follows the day's forecast: sunny, partly cloudy, cloudy, rain, storms, fog or
  snow, for today by day and for tomorrow after sunset (the same day as the forecast text under it).
  Set `windowScene: "current"` to show the weather right now instead: rain, snow or fog your station
  is measuring, then the solar sensor's sky, then Tempest's current conditions.
- **The plate** has the live reading, a **trend graph** of the last few hours (`trendHours`, default 6),
  feels-like and the chance of rain. A green dot means live; it turns amber when the station goes
  quiet. After a restart the graph is filled from the station's stored readings, so it is complete
  straight away.
- **Under the window:** humidity and dew point next to the day's forecast in words (tomorrow's after
  sunset), a row with wind, pressure and trend, UV, rain today and lightning strikes, then the forecast
  days. Tap the forecast for the 7-day popup, as in the classic card.

```js
{
  module: "MMM-GlassTempest",
  position: "top_left",
  config: {
    token: "...", stationId: "...", deviceId: "...",
    layout: "window",
    dayMode: "auto"
  }
}
```

The pictures are in `scenes/` (one day and one night picture per condition, about 40 KB each). To
use your own, replace a file with a 696 × 392 JPEG of the same name, for example a photo out of your
own window on a rainy day as `scenes/rain-day.jpg`. `tools/scenes/` has the script that made them.

## Setup

You need MagicMirror², **Node.js 22 or newer** (`node -v`), and a Tempest station.

### 1. Get your token, station ID and device ID

1. **Token:** at [tempestwx.com](https://tempestwx.com), go to Settings, Data Authorizations, then
   **Create Token**.
2. **Station ID:** the number in your station's web address, e.g. `tempestwx.com/station/229916/`.
3. **Device ID:** a *number*, **not** the serial printed on the device (`ST-00…`). Look it up (or paste
   the address into a browser):

   ```bash
   curl -s "https://swd.weatherflow.com/swd/rest/stations/YOUR_STATION_ID?token=YOUR_TOKEN"
   ```

   In the reply, under `devices`, find the entry with `"device_type":"ST"` (the sensor, not the `HB`
   hub) and copy its `device_id`, e.g. `1247299`.

### 2. Install

```bash
cd ~/MagicMirror/modules
git clone https://github.com/scottshaffer/MMM-GlassTempest.git
```

The folder name must stay exactly `MMM-GlassTempest`. On a Raspberry Pi nothing else is needed; see
[Animated icons](#animated-icons-optional) if you want them.

### 3. Add it to `config.js`

```js
{
  module: "MMM-GlassTempest",
  position: "top_left",
  config: {
    token: "YOUR_WEATHERFLOW_TOKEN",
    deviceId: "YOUR_DEVICE_ID",     // the number, not ST-00...
    stationId: "YOUR_STATION_ID",
    title: "Home Weather",
    units: "imperial",              // or "metric"
    dayMode: "auto"                 // light by day, dark at night
  }
},
```

Restart MagicMirror. The card says "Loading Tempest data…" until the first reading arrives, which can
take up to a minute.

If MagicMirror runs in Docker (for example MagicMirrorOS), edit the same `config.js`, then restart
with `docker restart mm` (use your container's name).

### Troubleshooting

| You see | Fix |
| :-- | :-- |
| Nothing at all | The module folder must be named `MMM-GlassTempest`, and `module:` in `config.js` must match. Check the MagicMirror log for errors. |
| "token, deviceId and stationId are required" | Fill in all three in the module's `config`. |
| "WeatherFlow rejected the token or station ID" | Re-check the token and station ID. |
| "no observations received. Check the deviceId" | `deviceId` is usually the `ST-…` serial; it must be the numeric `device_id` from step 1. |
| "unable to connect to the WeatherFlow realtime service" | Check the Pi's internet access, and that Node is 22 or newer. |
| Card looks faded | No reading for 5 minutes (`offlineThreshold`): check the station's power and Wi-Fi. |

For more detail set `debug: true` in the module's `config`; it logs every reading.

## Using it

**Forecast popup.** Tap or click the forecast panel (the small arrow in its title says it's tappable)
for the next seven days, each with its prevailing wind (the direction it blows from and the day's
average speed). It looks like the MMM-GlassClock popups. Tap the ✕, tap outside the card, or press Escape to close;
it also closes itself after 30 seconds. On a Pi touchscreen it covers the whole screen, so a tap on
another module only closes it.

![7-day forecast popup](screenshots/popup.jpg)

**Lightning.** The card counts strikes today and shows the last one's time and distance. A new strike
raises a banner across the whole page (red and urgent within 6 miles / km), which disappears after a
minute and won't reopen for 10 minutes.

![Lightning alert](screenshots/lightning.jpg)

**Day and night.** `dayMode: "auto"` switches to the light look at your station's sunrise and back at
sunset. The same times go out with every update, so MMM-GlassClock and MMM-GlassMonthlyCalendar with
`dayMode: "auto"` change at the same moment. The card also turns light whenever a theme sets
`body.mm-day`.

**With the other Glass modules.** Put the cards in the same region so they stack at matching widths,
for example the clock above the weather:

```js
{ module: "MMM-GlassClock", position: "top_left", config: { dayMode: "auto" } },
{ module: "MMM-GlassTempest", position: "top_left", config: { /* ... */ dayMode: "auto" } },
```

### Animated icons (optional)

By default the card uses static icons, which is what a Raspberry Pi gets. For animated
[Lottie](https://airbnb.io/lottie/) weather icons (classic layout, and the tiles in the 7-day
popup) you need the icon files, which come from [MMM-AmbientWeather](https://github.com/hearter20176/MMM-AmbientWeather).
You don't need to install that module, only borrow its `animations` folder:

```bash
# 1. Download MMM-AmbientWeather somewhere temporary
cd ~
git clone --depth 1 https://github.com/hearter20176/MMM-AmbientWeather.git

# 2. Copy its animations folder into this module, and install the player library
cp -r ~/MMM-AmbientWeather/animations ~/MagicMirror/modules/MMM-GlassTempest/animations
cd ~/MagicMirror/modules/MMM-GlassTempest
npm install --omit=dev          # installs lottie-web

# 3. Optional: delete the download
rm -rf ~/MMM-AmbientWeather
```

Without `git`, download the ZIP from the MMM-AmbientWeather page (Code, then Download ZIP), unzip it and
copy its `animations` folder to `MMM-GlassTempest/animations`.

Then restart MagicMirror. `performanceProfile: "auto"` already uses the animations in a desktop
browser and keeps static icons on a Raspberry Pi; set `"full"` to force them on the Pi too.

With Docker, `animations` goes in the module folder on the host (the one mounted into the container),
and `npm install` runs inside the container, for example
`docker exec -w /opt/magic_mirror/modules/MMM-GlassTempest mm npm install --omit=dev`
(use your container's name).

## Options

Only the first three are required. The rest are listed with their defaults.

| Option | Default | Description |
| :-- | :-- | :-- |
| `token`, `deviceId`, `stationId` | required | From [step 1](#1-get-your-token-station-id-and-device-id) |
| `title` | `"Home Weather"` | Card title; `""` hides it. The window layout shows it in the picture |
| `windowScene` | `"forecast"` | Window layout picture: the shown day's `"forecast"`, or the `"current"` sky |
| `layout` | `"classic"` | `"classic"` (icon card) or `"window"` ([window layout](#window-layout)) |
| `trendHours` | `6` | Window layout: hours of temperature history in the trend graph (1 to 24) |
| `units` | `"imperial"` | `"imperial"` (°F, mph, inHg, in) or `"metric"` (°C, km/h, hPa, mm) |
| `dayMode` | `"none"` | `"auto"` (light from sunrise to sunset), `"day"`, `"night"`, or `"none"` (light only if a theme sets `body.mm-day`) |
| `forecastSource` | `"tempest"` | `"tempest"` (WeatherFlow's forecast) or `"nws"` ([US National Weather Service](#us-forecast-from-the-national-weather-service)) |
| `forecastDays` | `3` | Days on the card (1 to 5); the popup always shows 7 |
| `forecastPopup` | `true` | Tap the forecast for the 7-day popup |
| `showForecastWind` | `true` | Show each day's prevailing wind (direction it blows from, average speed) in the 7-day popup |
| `forecastPopupScale` | `2` | Popup size: `1` compact, `2` twice as large. Shrinks to fit a small screen |
| `forecastPopupSeconds` | `30` | Popup closes itself after this long; `0` keeps it open |
| `showForecast`, `showForecastPrecip` | `true` | Forecast panel, and the chance of rain in it |
| `showSunTimes`, `showUV`, `showBarometer`, `showRainToday` | `true` | Show or hide those rows |
| `showLightning` | `"always"` | `"always"`, `"auto"` (only on days with strikes) or `"never"` |
| `lightningAlert` | `true` | Page-wide banner on a new strike |
| `lightningAlertPosition` | `"bottom"` | `"bottom"` or `"top"` |
| `performanceProfile` | `"auto"` | `"auto"`, `"pi"` (no animation) or `"full"` |
| `animateIcons` | `true` | `false` forces static icons |
| `reduceMotion` | `false` | Turn off animation and motion |

<details>
<summary>More options</summary>

| Option | Default | Description |
| :-- | :-- | :-- |
| `nwsRainPictureChance` | `40` | `forecastSource: "nws"`: chance of rain (%) at which the window shows a rain, storm or snow picture |
| `nwsInterval` | `30` | `forecastSource: "nws"`: minutes between NWS updates (10 or more) |
| `nwsContact` | the GitHub page | `forecastSource: "nws"`: contact text sent in the User-Agent, as NWS asks; an email address is ideal |
| `latitude` / `longitude` | station's | `forecastSource: "nws"`: location to forecast for; defaults to the station's own |
| `updateInterval` | `300000` | Forecast and rain-today refresh (ms, minimum 60000) |
| `offlineThreshold` | `300000` | Fade the card when no reading arrives for this long (ms) |
| `observationTimeout` | `180000` | No reading for this long: reconnect (ms) |
| `initialConnectionTimeout` | `180000` | No first reading after connecting: error and reconnect (ms) |
| `watchdogInterval` | `30000` | How often the connection is checked (ms) |
| `maxReconnectDelay` | `120000` | Cap on the reconnect back-off (ms) |
| `dayStart` / `dayEnd` | `"07:00"` / `"19:00"` | Light hours for `dayMode: "auto"` until the station's sunrise and sunset are known |
| `minWidth` / `maxHeight` | `260` / `null` | Card size limits (px) |
| `lightningAlertDuration` | `60` | Seconds the banner stays up |
| `lightningAlertCooldown` | `10` | Minutes before the banner can reopen |
| `lightningActiveMinutes` | `30` | How long after a strike lightning counts as active |
| `lightningDangerDistance` | `6` | Strikes this close (mi, or km when metric) use the urgent banner; `0` disables |
| `pressureTrendThreshold` | `0.01` | inHg change used for the trend when WeatherFlow doesn't give one |
| `weatherNotification` | `"AMBIENT_WEATHER_DATA"` | Notification other modules receive with each update |
| `lightningNotification` | `"AMBIENT_LIGHTNING"` | Notification other modules receive for each strike |
| `animations` | built in | Condition-to-Lottie-file map (see the source for the shape) |
| `debug` | `false` | Log every reading to the console |

</details>

## US forecast from the National Weather Service

WeatherFlow's daily forecast can disagree with what the NWS forecasters say (for example showing a
sunny picture on an overcast day). In the US you can take the forecast from
[api.weather.gov](https://www.weather.gov/documentation/services-web-api) instead. It is free and needs no key:

```js
config: { /* ...your other options... */ forecastSource: "nws" }
```

- The live readings still come from your Tempest. Only the days (high, low, wording, chance of rain,
  wind and the window picture) come from NWS, using the station's latitude and longitude.
- The picture follows NWS's wording: "Mostly Cloudy" shows cloud, "Sunny" shows clear, and rain or
  storm wording shows a rain or storm picture only when the chance of rain reaches
  `nwsRainPictureChance` (40% by default), so "Slight Chance Showers" at 20% stays a sky picture.
- If NWS can't be reached, or its data is more than 6 hours old, the card quietly falls back to WeatherFlow's forecast.
- NWS covers the US only. Its data is public domain.

## How it works

`node_helper.js` keeps two WeatherFlow connections and merges them into one payload, so the card gets
live readings and the forecast service's extras together:

| On the card | Comes from |
| :-- | :-- |
| temperature, humidity, wind, UV | Live station readings (WebSocket), about once a minute |
| sea-level pressure | Live station pressure plus the sea-level offset from the forecast service |
| trend, feels-like, current condition, rain today | WeatherFlow Better Forecast, refreshed every `updateInterval` |
| sunrise, sunset, forecast, chance of rain | WeatherFlow Better Forecast |
| lightning strikes today, last strike | Live readings; the last hour is filled in from WeatherFlow after a restart |

Notes: the rain total is WeatherFlow's for your station's local day, so it can lag a downpour by up
to `updateInterval`, while the "RAIN DETECTED" badge follows the gauge live. Lightning "today" counts
from when MagicMirror started (plus the last hour) and resets at local midnight; a restart never
re-announces an old strike.

## Credits and license

- This module was mostly re-written by Claude Opus
- UI, lightning logic and Lottie handling: [MMM-AmbientWeather](https://github.com/hearter20176/MMM-AmbientWeather) by Harry Arter (MIT)
- WeatherFlow connection design: [MMM-TempestWeather](https://github.com/dwburger/MMM-TempestWeather) by D.W. Burger (MIT)
- Weather data: WeatherFlow Tempest (subject to WeatherFlow's terms) and, optionally, the US National Weather Service (public domain).

MIT, see `LICENSE`.
