import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.alliancecolis.client",
  appName: "Alliance Colis Client",
  webDir: "dist",
  android: {
    path: "android-client",
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
