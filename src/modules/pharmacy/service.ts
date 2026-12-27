/** The pharmacy: every function checks who is asking before it reads or changes anything. */
import "server-only";

export { requireCounter } from "./access";
export { give, otherPharmacists, type Give, type GiveLine } from "./giving";
export * from "./counter";
export { askDiscount, askRefund, getSale, listSales, payBack, pharmacyDues, returnSale, sell, type SaleInput } from "./sales";
export {
  checkWardReturn, closeMedicineRequest, consumeItems, getMedicineRequest, issueMedicines, pharmaciesOf, receiveMedicines, requestMedicines, returnFromWard, waitingRequests, wardReturns,
  type Consumption, type IssueLine, type MedicineRequestInput,
} from "./wards";
