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

1. Turn the volume down.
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

![The Time tab in Distances mode](docs/time-tab-distances.png)

**Distances** sets everything from a tape measure. Enter all three and time correction switches on:

- Left speaker and right speaker: from your head to the front door speakers.
- Subwoofers: from your head to the **cones**, not the back of the box. For two subs, the point between them.

Whatever is nearer waits for whatever is farthest, so everything reaches you together.

**Fine-tune** shows the delays themselves, for adjusting by ear:

![The Time tab in Fine-tune mode](docs/time-tab.png)

| Control | Range | What it does |
|---|---|---|
| Left / Right speakers | 0 to 5 ms | Delays that side above the crossover |
| Subwoofer + | 0 to 5 ms | Both sides wait for the trunk subs |
| Subwoofer - | 0 to 5 ms | The bass waits instead |
| Crossover | 40 to 250 Hz | Which notes are delayed: only those above it |

Set the crossover to about the same number as your amp's low-pass. It does not filter the subs again.
Changing a distance after fine-tuning asks before it replaces your adjustments, and **Undo** brings them back.

1 ms is about 13.5 inches. The smallest step is one audio sample, about 0.02 ms or 0.3 inch.
With any delay set, the music plays 2 dB quieter to leave room for peaks.

The split is by frequency, not by speaker. BMW's underseat woofers also play bass, so they move together with the trunk subs.

## BMW's own sound settings

This app has no equalizer. Use the Harman Kardon one in iDrive, which works for every source.
Turn surround off while tuning, because it changes the timing between speakers.

## Tuning by ear (parked, optional)

Enter the distances first, then switch to **Fine-tune**.

1. **Voices:** play a song with one singer. Left of center: add left delay. Right of center: take some away. (For a driver on the left.)
2. **Bass:** move Subwoofer in 0.5 ms steps and keep the spot that hits hardest. Subs facing the rear sit behind their own box, so expect more than the tape says.
3. **Phase:** flip the phase or polarity on the amp, keep the louder one, and check step 2 again.

If you hear no difference, keep the measured values.

## Limits

- CarPlay music only. The original filter was tested in a car with wireless CarPlay. Wired should use the same audio path but is untested. If wired music arrives in an unsupported format, it plays without correction.
- Radio, Bluetooth, calls and Siri are unchanged.
- The Harman Kardon amp may apply its own delays after this. Tune by ear or measurement, not by tape measure alone.
- Each tweeter, midrange or rear speaker cannot be set separately.
