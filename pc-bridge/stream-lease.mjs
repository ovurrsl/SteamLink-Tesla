// Tek PC = tek aktif yayın. Yeni cihaz eskisini devralır.
// Üretim sırası tek iş parçacığında senkron olduğu için claim() atomiktir.

export function createStreamLease() {
  let generation = 0;
  let active = null;

  return {
    claim({ deviceKey, roomId, mode = 'stream' } = {}) {
      if (mode !== 'stream') {
        return {
          generation: active?.generation ?? 0,
          record: null,
          superseded: null,
          reason: null,
          ignored: true,
        };
      }
      const key = String(deviceKey || roomId || 'unknown');
      generation += 1;
      const record = {
        deviceKey: key,
        roomId: String(roomId || ''),
        generation,
        onSupersede: null,
      };
      const superseded = active;
      let reason = null;
      if (superseded) {
        reason = superseded.deviceKey === key ? 'same_device' : 'other_device';
      }
      active = record;
      if (superseded && reason) {
        try {
          superseded.onSupersede?.(reason, record);
        } catch {
          // Eski oturumun kapanışı yeni yayını durdurmamalı.
        }
      }
      return { generation, record, superseded, reason, ignored: false };
    },

    isCurrent(gen) {
      return Boolean(active && active.generation === gen);
    },

    release(gen) {
      if (active && active.generation === gen) {
        active = null;
        return true;
      }
      return false;
    },

    current() {
      return active ? { ...active, onSupersede: undefined } : null;
    },
  };
}
