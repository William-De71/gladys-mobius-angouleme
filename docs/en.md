# Möbius Angoulême

## Overview

This integration brings the **Möbius network** into Gladys: the buses of Grand Angoulême, run by the STGA. It gives the **next departures, corrected in real time, with their delay**, at the stops you choose (three in the form, up to 10 more with a button), filtered by line and direction. Each stop becomes a device to show on a dashboard and to use in scenes.

The data come from the **official open data of Möbius** (STGA, Grand Angoulême) under the ODbL 1.0: no account and no key to create. The **timetable** of the season (GTFS) is asked again once a day, downloaded only when it changed, and kept by the integration. The **real time** (GTFS-RT) of the whole network is read in **one request for every followed stop**, every minute by default (every 10 minutes when no stop announces anything within half an hour, at night).

Möbius gives the **estimated time of its buses for about the next hour**: those departures have their estimated time and their delay. The others are the **timetable**, marked "(timetable)". **Cancelled trips** and **stops not served** (a diversion, a run cut short) are shown; a bus already gone is no longer announced, even when it was early. Forecasts that are plainly wrong are dropped: a run whose next platforms all carry the same instant (a frozen forecast) or an estimate more than 10 minutes early; the last real delay of the run is then carried on.

Möbius publishes **no traffic messages** in its open data: the integration therefore shows none. The disruption messages stay on [stga.fr](https://www.stga.fr/). Diversions do show in the real time, though: during the works of the Franquin area (since May 2026), Franquin is no longer served, and Hôtel de Ville and Les Halles are not served in one direction by several lines; those departures show as "cancelled".

This is a **cloud** integration: it contacts `data.gouv.fr` (timetable) and `proxy.transport.data.gouv.fr` (real time) only. Nothing else leaves your network.

## Requirements

- Gladys Assistant 5.3.0 or later.
- Nothing else: the open data of Möbius need no account.

## Configuration

| Field                    | What to enter                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Stop 1, 2, 3             | The name of the stop as written on it ("Angoulême Hôtel de Ville", "Gambetta") or the id of a platform ("20119"). |
| Line                     | Only this line: "A", "B", "1", "N1", "S1". Empty: every line of the stop.                                         |
| Direction                | Only the destinations holding these words: "Ruelle", "La Couronne \| Soyaux". Empty: both ways.                   |
| Reading of the real time | Every 30 seconds, every minute, every 2 minutes or every 5 minutes.                                               |
| Language of the texts    | Names of the devices, summaries and outputs of the scenes. Stop names and destinations stay in French.            |

A stop gathers the platforms of one name in one place: "Angoulême Gare SNCF" gives the buses of both directions. A name in two places makes two stops: their lines tell them apart. The **Find a stop** button gives the stops holding a few words, with the ids of their platforms and their lines ("Angoulême Gare SNCF [20119, 20120, 23513, 23528] → A, 2, 4, 5, 6, 8, 10, NAU, 51, 60, 65, 70, S1, S2"). A few words are enough when one stop only holds them. **Test the connection** asks for the timetable again and reads each stop at once.

A line is written as on the bus: the BHNS "A" and "B" ("BHNS A" works too), "1" to "10", the shuttles "NAU", "N1" and "N2", "20" to "32", "ME1", "MP1", the school lines "50" to "82" and the Studibus "S1" and "S2". The route ids of Möbius are other numbers ("174" is the line A): always type the name. **Demand-responsive transport** (the lines TAD01 to TAD11, on booking) is never announced as a departure, and its lines are not offered.

More stops than the three of the form (home, work, school…): **Add a stop** takes the same three fields — stop, line, direction — and follows up to 10 more stops. **List the stops** shows every followed stop, numbered; **Remove a stop** takes that number (or the name). The added stops are kept in the configuration of Gladys, so in its backups.

## Usage

### Devices

In the **Discover** tab, create the devices you want: **Möbius \<stop\>**, with the next departure as text ("A → Ruelle Cité Scolaire · 3 min (+1 min late)"), the wait of the next departure and of the following one (minutes), and the delay of the next one (minutes, published only when it is followed in real time).

At night, with no departure in the next three hours, the device gives the first departure of the morning.

### Dashboard widget

![The Möbius departures widget (generated illustration, not a screenshot)](https://raw.githubusercontent.com/William-De71/gladys-mobius-angouleme/main/docs/assets/widgets.en.png)

**Angoulême departures**: the next departures of a stop, compact. One row per line and destination, with its next two departures, each with its unit ("2 min · 17 min"; the time beyond an hour of wait: "23:55 · 00:05"). A departure of another day gives its day ("tomorrow 05:40") and is then shown alone. The trips cancelled within the hour and the stops not served are shown ("7 min · cancelled 18:58 · 22 min") and turn the row orange, like a delay of 5 minutes or more. When a row is too long, the departure after goes first, then the cancellations: the next departure always stays. The **Routes shown** setting sets the number of rows. Choose a followed stop, or type any stop (and a line) in the settings of the widget. With **Several stops**, one widget shows several stop devices: those of one stop are gathered under its name; for different stops, each stop starts with a row of its name.

### Scenes

Triggers, once per change (the first reading is only a baseline):

- **Möbius: departure soon**: a departure of a followed stop leaves in 2, 3, 5, 10, 15 or 20 minutes, counted on its real-time estimate.
- **Möbius: departure cancelled**: a trip of the next hour at a followed stop is cancelled, or does not serve the stop (diversion).

Each gives a ready-made sentence, `{{triggerEvent.data.summary}}`, and its values (line, destination, time, delay…). The action **Möbius: next departures** returns the same kind of values, to put in a message or test in a condition.

Examples:

- When the A towards La Couronne leaves Angoulême Gare SNCF in 10 minutes → turn the hall lamp green.
- When a departure of your stop is cancelled (a diversion, for example) → send the summary to your phone before you leave.
- Every weekday at 7:30 → read the next departures of your stop and have the kitchen speaker announce them.

### Transport

Cloud only: the data come from the internet. The timetable once a day, the real time of the whole network in one request.

## Troubleshooting

- **"Unknown or ambiguous"**: use **Find a stop**, then copy the exact name or a platform id; for a line, its name as on the bus ("A", "1", "N1", "S1").
- **"(timetable)" after a departure**: the trip is not followed in real time yet (Möbius sends about the next hour); the time is the timetable, which does not know the diversions under way.
- **A "cancelled" departure at a stop of the centre**: the bus is diverted and does not serve that platform (works of the Franquin area, Christmas market…); the details are on stga.fr.
- **No departure in the direction typed**: the destinations are the last stops of the trips ("Ruelle Cité Scolaire", "La Couronne Gallands", "Soyaux L.P. Grégoire", "Fléac Gymnase"); empty the direction to see them all.
- **No traffic messages**: Möbius publishes none in its open data; see stga.fr.
- **"The open data of Möbius do not answer"**: the integration tries again at each reading; meanwhile, the departures come from the timetable kept.
- **To report a problem**: press **Diagnostic**, then copy the lines starting with "Möbius diagnostic" from the Logs tab into a GitHub issue or a reply on the forum, with the versions of Gladys and of the integration.
