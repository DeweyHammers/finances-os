/**
 * use-push-device.ts — the React side of bank-notifications.ts: the
 * `PushDevice` rows on the app's connection, and the check at every start
 * that the database still holds this install's push address.
 */
import { useEffect, useMemo, useRef } from "react";
import { deviceName, keepAddressCurrent, type DeviceRows, type PushDeviceRow } from "./bank-notifications";
import { useConnection, useConnectionStatus } from "./ConnectionProvider";
import { pushAvailability } from "./push-plugin";
import { asApiRows, modelOf, useWriter } from "./queries";
import { pushStorage } from "./settings-storage";

/**
 * The `PushDevice` rows through the shared data layer — the same writes as a
 * transaction's (`useWriter`), so the lists that show them refetch. A failed
 * call throws and has already told the status line.
 */
export function useDeviceRows(): DeviceRows {
  const connection = useConnection();
  const writer = useWriter();
  return useMemo<DeviceRows>(
    () => ({
      async list() {
        const result = await connection.run((store) => store.list(modelOf("PushDevice"), {}));
        return asApiRows<PushDeviceRow>(result.items);
      },
      create: async (values) => (await writer.create("PushDevice", values)) as unknown as PushDeviceRow,
      update: async (id, values) => (await writer.update("PushDevice", id, values)) as unknown as PushDeviceRow,
      remove: (id) => writer.remove("PushDevice", id),
    }),
    [connection, writer],
  );
}

/**
 * Once per start of the app, as soon as the database answers: hand this
 * install's push address over again (bank-notifications.ts →
 * keepAddressCurrent). Does nothing while notifications are off, and nothing
 * in a build or a browser that cannot receive them. A failure (the database
 * dropped out in that moment) is tried again when the phone is next connected.
 */
export function useKeepPushAddress(): void {
  const { state } = useConnectionStatus();
  const rows = useDeviceRows();
  const done = useRef(false);
  useEffect(() => {
    if (state !== "connected" || done.current) return;
    const availability = pushAvailability();
    if (availability.kind !== "ready") return;
    done.current = true;
    keepAddressCurrent({ push: availability.plugin, storage: pushStorage, rows, name: deviceName(navigator.userAgent) }).catch(() => {
      done.current = false;
    });
  }, [state, rows]);
}
