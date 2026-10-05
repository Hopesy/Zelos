export {};
declare module "vue" {
  export interface GlobalComponents {
    AppSelect: (typeof import("./components/AppSelect.vue"))["default"];
    BrandMark: typeof import('./components/BrandMark.vue')['default']
    Icon: (typeof import("./components/Icon.vue"))["default"];
    Button: (typeof import("./components/ui/button"))["Button"];
    Input: (typeof import("./components/ui/input"))["Input"];
    Textarea: (typeof import("./components/ui/textarea"))["Textarea"];
    Switch: (typeof import("./components/ui/switch"))["Switch"];
    Modal: (typeof import("./components/Modal.vue"))["default"];
    EmptyState: (typeof import("./components/EmptyState.vue"))["default"];
    SearchBox: (typeof import("./components/SearchBox.vue"))["default"];
  }
}
