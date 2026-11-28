import { View, div } from "gpui-kit";
import { checking, closeOverlay, props, run, notify } from "herdr";
import { location } from "./layout.js";
import { launchSieve } from "./launch.js";
import { findSieveTab } from "./registry.js";

export default class OpenSieve extends View {
  init(_p, cx) {
    if (checking()) return;
    const where = location();
    const overlay = props()?.overlay;
    // A window copy is still being registered during init. Dispatch the
    // actions only once the overlay is live so closing removes that copy.
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      launchSieve({ where, existing: findSieveTab(where), overlay, run, close: closeOverlay, notify });
    });
  }
  render() { return div(); }
}
