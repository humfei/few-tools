Component({
  properties: {
    tool: {
      type: Object,
      value: {},
    },
  },

  methods: {
    onTap() {
      this.triggerEvent('select', { id: this.properties.tool.id });
    },
  },
});
