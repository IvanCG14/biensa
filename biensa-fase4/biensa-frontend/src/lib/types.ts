export type Community = { code: string; name: string; parish: string; canton: string; province: string };
export type SubjectRow = { code: string; status: "active" | "withdrawn"; sex: "F" | "M" | "X" | null; age_band: string | null; enrolled_at: string;
  community_code: string | null; community_name: string | null; device_id: string | null; has_user: boolean };
export type SubjectDetail = {
  code: string; status: "active" | "withdrawn"; sex: "F" | "M" | "X" | null; age_band: string | null; enrolled_at: string;
  community: { code: string; name: string } | null;
  device: { device_id: string; assigned_at: string; st: "online" | "offline" | null; rssi: number | null; last_seen_at: string | null } | null;
  user: { username: string; must_change_password: boolean; temp_expires_at: string | null } | null;
};
export type DeviceRow = { device_id: string; st: "online" | "offline" | null; fw: string | null; rssi: number | null; backlog: number | null; last_seen_at: string | null; subject_code: string | null };
export type TempCredentials = { username: string; temp_password: string; expires_at: string };
export const AGE_BANDS = ["18-29", "30-39", "40-49", "50-59", "60-69", "70+"] as const;
