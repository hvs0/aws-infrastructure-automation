import { useQuery } from "@tanstack/react-query";
import { fetchInventory, type Inventory } from "./api";

export function useInventory() {
  return useQuery<Inventory>({
    queryKey: ["inventory"],
    queryFn: ({ signal }) => fetchInventory(signal),
  });
}
