export const ADMIN_PATH = "/_snp/7d4a9c2e6b1f4380a5d7e2c9b614f03a";

export function adminPath(section = "") {
  return section ? `${ADMIN_PATH}/${section}` : ADMIN_PATH;
}
