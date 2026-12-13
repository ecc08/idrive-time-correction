# Time correction for CarPlay music (iDrive 7)

Built on NamelsMissing's Equalizer DSP (GPL-3.0), with the equalizer removed from the app and time correction added.

**Status: passes its tests on a Mac and on Linux, never run in a car.** The compiled filter is tested on Linux with
simulated CarPlay audio. Real CarPlay, the head unit's load and the sound in the car are still untested.

## Before installing

- iDrive 7 with root access and [MGU Store](https://github.com/robertnisipeanu/mgu-store).
- If the original Equalizer DSP is installed, switch its CarPlay filter off first. This app replaces it and uses the same ID, so do not update it from the original source.
- `idrive7-renderd` and `mgu-inputgate` from `cauliflowermossgrape/idrive7-apps`.

## Install (parked, on stable power)

1. MGU Store: **Settings > Add source**, enter `ecc08/idrive-time-correction`, and choose the **main** branch.
2. Install **Time Correction**. The Store should add its DSP service with it.

## First start (parked)

1. Kicker gain down, volume low.
2. Open Time Correction, go to **CarPlay**, and tap **Connect to CarPlay** twice. CarPlay restarts and is gone for about 10 seconds.
3. Play music. The tab should show *Connected* and *Corrected*. If CarPlay crashes, the app is meant to disconnect itself.
4. Check a call, Siri and a navigation prompt before driving.

## Safety checks

"Connected" means a small add-on is running inside CarPlay and applies your delays to the music.

- If the add-on does not load, or CarPlay crashes while connected, the app disconnects itself.
- So do two starts in a row where CarPlay did not run for 2 minutes. A normal short trip of 20 seconds or more does not count, up to five in a row.
- When a check has disconnected the app, the Time tab shows an orange bar with the reason; tap it to open the CarPlay tab, and the CarPlay tab shows **Safety check: DISCONNECTED BY SAFETY CHECK**. There is no pop-up outside the app.
- *Checking* means this start has not reached 2 minutes yet. *No problems so far* means no failed start is being counted.

To reconnect, park and tap **Connect to CarPlay** twice. If it happens again, stop retrying and save a report in Diagnostics.

To undo everything: **Disconnect from CarPlay**, then uninstall the app and the DSP service in MGU Store.

## Controls

![The Time tab](docs/time-tab.png)

Tap a slider to jump, use - and + to fine-tune. **Step** changes how far one press moves. **Reset delays** can be undone with the next press.
The car shows how long each part waits in total.

| Control | Range | What it does |
|---|---|---|
| Left / Right speakers | 0 to 5 ms | Delays that side above the crossover |
| Subwoofer + | 0 to 5 ms | Delays the speakers so the trunk subs catch up |
| Subwoofer - | 0 to 5 ms | Delays the bass instead |
| Crossover | 40 to 250 Hz | Where bass and speakers are split |

1 ms is about 13.5 inches. The smallest step is one audio sample, about 0.02 ms or 0.3 inch.
With any delay set, the music plays 2 dB quieter to leave room for peaks.

The split is by frequency, not by speaker. BMW's underseat woofers also play bass, so they move together with the trunk subs.

## Starting values from a tape measure

Measure in a straight line from where your head sits to: the left front speaker, the right front speaker, and the **cones** of
the subwoofers (not the back of the box; for two subs, the point between them). For a driver on the left:

- Left speakers: right distance minus left distance. Right speakers: 0.
- Subwoofer: sub distance minus right distance.

Subs that face the rear sit behind their own box, so their sound travels further than the tape says. Expect to end up higher.

## BMW's own sound settings

This app has no equalizer. Use the Harman Kardon one in iDrive, which works for every source.
Turn surround off while tuning, because it changes the timing between speakers.

## Tuning (parked, car in its normal listening state)

1. Turn the Kicker's gain and the volume down. Set the Kicker's bass boost to zero and iDrive's equalizer flat.
2. Set the Time tab's crossover close to the Kicker's low-pass setting. 80 Hz is a good start.
3. **Left/right:** play a track with a centred voice. Add delay to the side nearest you until the voice sits in the middle of the dash. On a left-hand-drive car that is the left side, often around 0.5 to 1.5 ms.
4. **Subwoofer:** play a steady tone at the crossover frequency. From the driver's seat, step the Subwoofer control and keep the loudest setting. Then flip the Kicker's phase or polarity and repeat. Keep the better of the two.
5. Check with real music: kick drums should sound like one hit from the front.
6. Compare with **Time correction ON/OFF**, then bring the Kicker's gain back up slowly.

A phone app that shows sound level makes step 4 easier.

## Limits

- CarPlay music only. The original filter was tested in a car with wireless CarPlay. Wired should use the same audio path but is untested. If wired music arrives in an unsupported format, it plays without correction.
- Radio, Bluetooth, calls and Siri are unchanged.
- The Harman Kardon amp may apply its own delays after this. Tune by ear or measurement, not by tape measure alone.
- Each tweeter, midrange or rear speaker cannot be set separately.
