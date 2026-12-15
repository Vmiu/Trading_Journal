import type { ComponentType } from "react";
import type { Currency } from "../api";
export interface FeatureProps {
  currency: Currency;
  revision: number;
  onChanged: () => void;
}
export interface JournalFeature {
  id: string;
  label: string;
  component: ComponentType<FeatureProps>;
}
