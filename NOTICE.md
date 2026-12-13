# Credits and changes

This is a modified version of **mgu-apps** by **NamelsMissing** and contributors
(https://github.com/NamelsMissing/mgu-apps, commit fddd8eec5461a5f477766e3144e6f7384df64114),
licensed under the GNU General Public License v3.0 only. This version is under the same license.
Files marked `SPDX-License-Identifier: MIT` keep the MIT license of their authors.

The app kit comes from cauliflowermossgrape/idrive7-apps (MIT). Its notice and the other
third-party notices are kept in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Changes, December 2026

- Time correction: per-side delay, subwoofer shift and a crossover in the audio filter, the DSP service and the app (new Time tab, settings format v3).
- Messages translated from German to English; app title and screens changed.
- The app's equalizer, presets and BMW sound controls removed. The service and filter still contain the original equalizer code, which the app keeps flat.
- Large audio buffers moved off the audio thread's stack.
- Store catalog reduced to this app and its DSP service. Tests and build checks extended.

No warranty; see sections 15 and 16 of the [LICENSE](LICENSE). BMW and iDrive are trademarks of BMW AG.
