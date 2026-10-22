Component({
  options: { multipleSlots: true },
  properties: {
    bindings: { type: Array, value: [] },
    busy: Boolean,
    invitationReady: Boolean,
    sharePreparing: Boolean,
    shareError: String,
    invitationActive: Boolean,
    error: String,
  },
  methods: {
    preventMove() {},
    onAction(event) {
      if (this.properties.busy) return;
      this.triggerEvent('action', event.currentTarget.dataset);
    },
  },
});
