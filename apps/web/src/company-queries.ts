import { readAreaPlants, readCompanyReview, readCompanySettings } from "@ptw/api-client";
import { queryOptions } from "@tanstack/react-query";
import { rejected } from "./setup-status";

export const companySettingsQuery = queryOptions({
  queryKey: ["company"],
  staleTime: 60000,
  queryFn: async ({ signal }) => {
    const response = await readCompanySettings({ signal });
    if (response.status !== 200) throw rejected(response.data, "Could not load company settings");
    return response.data;
  },
});

export const companyReviewQuery = queryOptions({
  queryKey: ["company", "review"],
  refetchInterval: 15000,
  queryFn: async ({ signal }) => {
    const response = await readCompanyReview({ signal });
    if (response.status !== 200) throw new Error(response.data.title);
    return response.data;
  },
});

export const companyPlantsQuery = queryOptions({
  queryKey: ["company", "area-plants"],
  staleTime: 60000,
  queryFn: async ({ signal }) => {
    const response = await readAreaPlants({ signal });
    if (response.status !== 200) throw new Error(response.data.title);
    return response.data.plants;
  },
});
