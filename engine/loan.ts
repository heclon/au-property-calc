// LoanInterestHelper: first-12-month figures. P&I pays principal + interest (cash flow); only the interest part is tax-deductible.
import type { CalcRequest } from '../contracts/contracts.ts';

export interface LoanYearOne {
  monthlyPayment: number;
  annualPayment: number; // cash out of pocket
  annualInterest: number; // deductible part
}

export function loanYearOne(loan: CalcRequest['loan']): LoanYearOne {
  const { loanAmount: principal, interestRate, loanType, loanTermYears } = loan;
  if (principal === 0) return { monthlyPayment: 0, annualPayment: 0, annualInterest: 0 };

  if (loanType === 'interest_only') {
    const interest = (principal * interestRate) / 100;
    return { monthlyPayment: interest / 12, annualPayment: interest, annualInterest: interest };
  }

  const monthlyRate = interestRate / 1200;
  const months = loanTermYears * 12;
  const payment = monthlyRate === 0 ? principal / months : (principal * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -months));
  let balance = principal;
  let interest = 0;
  for (let month = 0; month < 12; month++) {
    const monthInterest = balance * monthlyRate;
    interest += monthInterest;
    balance -= payment - monthInterest;
  }
  return { monthlyPayment: payment, annualPayment: payment * 12, annualInterest: interest };
}
