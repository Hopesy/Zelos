import { createRouter, createWebHashHistory } from "vue-router";
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/workspaces", component: () => import("./pages/WorkspacesPage.vue") },
    { path: "/devices", component: () => import("./pages/DevicesPage.vue") },
    { path: "/share/:token", component: () => import("./pages/SharedArtifactPage.vue") },
    {path:"/tools",component:()=>import("./pages/ToolsPage.vue")},
    { path: "/", component: () => import("./pages/HomePage.vue") },
    {
      path: "/assistant",
      component: () => import("./pages/AssistantPage.vue"),
    },
    { path: "/projects", component: () => import("./pages/ProjectsPage.vue") },
    {
      path: "/projects/:id",
      component: () => import("./pages/ProjectDetail.vue"),
    },
    {
      path: "/task/:id",
      component: () => import("./pages/ConversationPage.vue"),
    },
    {
      path: "/market/:kind",
      component: () => import("./pages/MarketPage.vue"),
    },
    {
      path: "/schedules",
      component: () => import("./pages/SchedulesPage.vue"),
    },
    { path: "/library", component: () => import("./pages/LibraryPage.vue") },
    {
      path: "/artifacts",
      component: () => import("./pages/ArtifactsPage.vue"),
    },
    {
      path: "/inspiration",
      component: () => import("./pages/InspirationPage.vue"),
    },
    {
      path: "/integration/:service",
      component: () => import("./pages/IntegrationPage.vue"),
    },
    {
      path: "/settings/:section?",
      component: () => import("./pages/SettingsPage.vue"),
    },
    { path: "/search", component: () => import("./pages/SearchPage.vue") },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});
