# Changelog

## [0.4.0]

- The node helper logs each NWS fetch: periods and days received with their date range, the forecast grid on first lookup, and on failure why and which forecast is in use.
- Fix: the NWS options were not passed from the module to its node helper, so `forecastSource: "nws"` had no effect.
- New `forecastSource: "nws"`: take the forecast (high, low, wording, chance of rain, wind and the
  window picture) from the US National Weather Service while the live readings stay on the Tempest.
  Rain, storm and snow pictures need `nwsRainPictureChance` (default 40%). Falls back to WeatherFlow's
  forecast when NWS is unreachable or over 6 hours old. Options: `nwsRainPictureChance`,
  `nwsInterval`, `nwsContact`, `latitude`, `longitude`. The default stays `"tempest"`.

- New `layout: "window"`: a picture of the day's weather through a window (7 conditions, day and night),
  the temperature on a liquid-glass plate with a live/offline dot, feels-like and chance of rain, and a
  temperature trend graph (`trendHours`, default 6) filled from the station's stored observations after
  a restart. Under it: humidity and dew point beside the day's forecast in words (tomorrow's after
  sunset), a readings row and forecast bars; tap for the 7-day popup.
- The 7-day popup shows each day's prevailing wind direction and average speed (`showForecastWind`),
  shown with an arrow pointing the way the wind blows, worked out from WeatherFlow's hourly forecast; today's figure covers the hours still to come.
- Window layout: before sunrise the card (picture, text, chance of rain) shows today's forecast;
  tomorrow's appears only after sunset in the evening. Previously any time the sun was down,
  including 6:40 AM, showed tomorrow's. "Today" is also picked by date, so a forecast that is a
  few minutes stale across midnight can't show yesterday's.
- The window picture follows the forecast for the day the card shows (today's by day, tomorrow's
  after sunset) instead of the current sky; `windowScene: "current"` restores the current-sky
  behaviour. The lightning bolt in the thunderstorm pictures is now on the right, clear of the
  temperature plate, so day and night storms no longer look like the rain pictures.
- Removed the tree from all 14 scene pictures; the daytime thunderstorm picture is much brighter.
- Lighter daytime rain picture with visible rain streaks, so it no longer reads as night.
- Sunny vs overcast now comes from the station's solar sensor: the last 15 minutes of solar
  radiation are compared with a clear-sky model for the sun's height (needs the sun above 12 degrees),
  so a solid overcast no longer shows as sunny when Tempest's model icon says clear. Rain, snow and
  fog from Tempest are still honoured.
- The weather picture and the classic card's animation now follow the current sky, not today's
  forecast (`windowScene: "forecast"` restores the old daytime behaviour). Tempest's "possibly
  rainy/snowy" now shows as cloud; only measured or reported precipitation shows rain or snow.

## [0.3.0]

- Tap or click the forecast panel for a 7-day popup (`forecastPopup`, `forecastPopupSeconds`,
  `forecastPopupScale`), styled like the MMM-GlassClock popups (glass card, accent border, round ✕
  button); tap ✕, outside the card, or press Escape to close.
- "Rain today" row (`showRainToday`).
- Lightning now shows strikes today only; the last-hour count was removed.
- Forecast panel tinted so day tiles stand out; fixed the faint diagonal line on tall cards and the
  moving shimmer under `reduceMotion`; fixed the card flicker on refresh.
- README rewritten for first-time setup, with screenshots.

## [0.2.0]

- Full day (light glass) look: card, text, forecast tiles, temperatures, badges, lightning row and
  the page-wide lightning banner.
- `dayMode`: `"auto"` switches at the station's sunrise and sunset (falling back to
  `dayStart`/`dayEnd`); `"day"` and `"night"` fix the look. The live card flips without a re-render.
- The light look also follows `body.mm-day` from a theme or MMM-GlassMonthlyCalendar.

## [0.1.0]

- First release: the MMM-AmbientWeather glass card fed by a WeatherFlow Tempest station.
- Live observations from the Tempest WebSocket, forecast and current conditions from Better Forecast.
- Lightning row, badge and page-wide strike banner driven by the Tempest strike counters.
