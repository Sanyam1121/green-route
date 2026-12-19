# Green Route

A route finder for Jalandhar, Ludhiana, Amritsar, Phagwara, Mohali, Chandigarh and Patiala. It finds the quickest way across the city with the fewest red lights, using galiyan when that's faster.

**Open it:** https://sanyam1121.github.io/green-route/ (install it from the menu to use it like an app)

## Features
- **Four route options:** Best, Galiyan (small streets), Shortest, and Fewest red lights. Each shows time, distance, red lights and how much of the route is through galiyan.
- **Car or bike, plus traffic level:** Auto picks traffic from the time of day. Main roads slow down at rush hour, so routes move into galiyan.
- **Voice navigation inside the app** in English, Hindi or Punjabi. It gives turn-by-turn directions ("turn left into the gali"), warns about red lights, cameras and reports ahead, and re-routes automatically if you go off route.
- **Shared reports:** police naka, traffic jam, road blocked, potholes, waterlogging, red light, camera, and too narrow for a car. Reports are shared through [ntfy.sh](https://ntfy.sh) and last 12 hours. Blocked roads, potholes, waterlogging and jams change the route.
- **Saved places and recent trips:** Home, Work or any name, one tap to go.
- **Leave now or later?** Compares leaving now, in 15, 30 or 60 minutes.
- **Savings counter:** red lights skipped and minutes saved each week.
- **Arrival time and fuel cost:** every route shows when you'll reach and roughly what it costs in petrol. Set your petrol price and car or bike mileage in Settings.
- **Dark map** for night driving. **Share** a route on WhatsApp.
- **Car, bike, cycle or walk:** walking and cycling use footpaths, cycle paths and lanes vehicles can't take, and walkers can go both ways on one-way streets.
- **Voice search** in English, Hindi or Punjabi: tap 🎤 and say "ghar le chalo", "Model Town jana hai", "bus stand se model town" or "nearest petrol pump".
- **Instant suggestions** from every named place in the city (shops, hospitals, gurdwaras, mandirs, schools, markets, roads, localities), plus nearest-of-type searches like petrol pump, ATM, chemist or hospital. Hindi and Punjabi spellings work too.
- **Game-style map and motion:** a dark game look with a glowing purple GPS line. Your arrow glides smoothly. While navigating, the map turns so your direction is always up, with a 3D tilt; a round radar minimap is one tap away. A beam from your dot shows where you're facing (phone compass when slow, GPS direction when driving). The ◎ button cycles follow me → compass → off.
- **Every chowk marked:** major junctions and roundabouts found from the road network and named from OpenStreetMap, Overture and addresses ("Opp. BMC Chowk" → BMC Chowk). Chowks show on the map, appear in search, in the route card ("Via Jyoti Chowk → BMC Chowk") and in voice directions ("At BMC Chowk, turn left"). Tap an unnamed chowk to name it.
- **Street widths:** estimated for every gali from the gap between buildings (Overture building outlines). Car routes avoid lanes under 3.5 m, go slow through 3.5–5 m lanes, and warn before them. Turn on *Show street widths* to colour the map.
- **Narrow lanes:** car routes avoid lanes mapped as narrow, and lanes closed to cars.
- **Stops on the way**: add up to 5 stops, put them in the quickest order, or add the nearest petrol pump.
- **Avoid a road**: tap a road you never want to use; every route stays off it.
- **Night safety**: after 7 pm, lit main roads are preferred over empty galiyan.
- **School and market rush**: roads by schools at opening/closing time and markets in the evening count as slow.
- **Learned waits**: while navigating, the app notes how long you actually wait at each light and uses that for times and routes. Stays on your phone.
- **Commute card**: with Home and Work saved, see the time now, in 15 and in 30 minutes, and go in one tap.
- **Parking**: save where you parked and walk back to it.
- **Live location**: share a link so family can watch your trip; it stops when you arrive.
- **SOS**: one tap for 112, 108, the nearest hospital or police station, or sharing your live location.
- **Better reports**: add a photo, and confirm a report is still there so it lasts longer.
- **Jam prompt**: if you're stuck on a main road, it offers to tell others about the jam.
- **Weekly card**: share an image of the red lights and minutes you saved this week.

## Data sources
- Roads, signals, footpaths and cameras: © OpenStreetMap contributors (ODbL), updated weekly.
- Extra places (shops, ATMs, petrol pumps, hospitals, gurdwaras, mandirs, malls…): © Overture Maps Foundation (CDLA-Permissive-2.0), updated monthly.
- Traffic lights seen in street photos: Mapillary (CC BY-SA), weekly once a `MAPILLARY_TOKEN` repository secret is added.

## How it works
- Road, signal and camera data come from OpenStreetMap. A GitHub Action (`.github/workflows/update-data.yml`) downloads it weekly into `data/v2/`. To refresh now: **Actions → Update map data → Run workflow**.
- OpenStreetMap is missing most signals, so busy main-road junctions count as **likely red lights** (amber dots). Correct them with **Fix red lights**.
- Routing (Dijkstra) runs in your browser: `js/core.js`. The app is `js/app.js`, and translations are in `js/i18n.js`.
- To add a city, add its bounding box to `CITIES` in `scripts/fetch-data.mjs` and `js/app.js`.
