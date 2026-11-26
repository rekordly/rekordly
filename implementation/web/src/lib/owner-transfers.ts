// Why money moved between your personal space and your business, in plain words.
// `into` = personal → business; otherwise business → personal.

import { ArrowCircleDownLeft, ArrowCircleUpRight, HandCoins, Receipt, Vault, Wallet, type Icon } from "@phosphor-icons/react";

export interface OwnerPurpose {
  key: string;
  label: string;
  description: string;
  into: boolean;
  icon: Icon;
}

export const OWNER_PURPOSES: OwnerPurpose[] = [
  { key: "owner_capital_contribution", label: "Put money into the business", description: "Your own money, to fund the business", into: true, icon: Vault },
  { key: "owner_loan", label: "Lent money to the business", description: "The business will pay you back", into: true, icon: HandCoins },
  { key: "personal_expense_paid_for_business", label: "Paid a business cost myself", description: "You paid from your pocket", into: true, icon: Receipt },
  { key: "owner_drawing_distribution", label: "Took money out", description: "Pay yourself from the business", into: false, icon: Wallet },
  { key: "owner_loan_repayment", label: "Business paid back my loan", description: "Repaying money you lent", into: false, icon: ArrowCircleDownLeft },
  { key: "business_expense_reimbursement", label: "Business paid me back", description: "For a cost you covered", into: false, icon: ArrowCircleUpRight },
];

export const ownerPurposeLabel = (key: string) => OWNER_PURPOSES.find((purpose) => purpose.key === key)?.label ?? key.replace(/_/g, " ");
export const ownerPurposeInto = (key: string) => OWNER_PURPOSES.find((purpose) => purpose.key === key)?.into ?? true;
