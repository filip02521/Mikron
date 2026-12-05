/**
 * @name Server action without authentication
 * @description Every exported async function starting with "action" must call
 *              an authentication function from @/lib/auth. This catches
 *              accidentally exposed server actions that skip auth checks.
 * @kind problem
 * @id js/mikron/server-action-missing-auth
 * @problem.severity error
 * @tags security
 * @external help https://nextjs.org/docs/app/building-your-application/data-fetching/server-actions-and-mutations
 */

import javascript

/**
 * Funkcje autentykacyjne używane w projekcie Mikron.
 * Każda server action musi wywołać przynajmniej jedną z nich.
 */
bindingset[fnName]
predicate isAuthFunction(string fnName) {
  fnName in [
    "getSessionUser",
    "getSessionUserForMutation",
    "requireAdmin",
    "requireAdminForMutation",
    "requireAdminOrSalesTeamManagement",
    "requireSalesAccount",
    "requireSalesAccountOrTeamManagement",
    "requireSalesTeamManagement",
    "requireOperations",
    "requireZdEstimateAdmin",
    "requireWarehouse",
    "requireTeethPanel",
    "requireReceiveMutateForOrders",
    "requireReceiveNotificationFlush",
    "requireSupplierManagement",
    "requireSubiektLookup",
    // Panel serwisu (serwis, magazyn, zakupy, admin) i podpowiedzi Subiekta dla serwisu — oba wołają requireLoggedInUser()
    "requireServicePanel",
    "requireSubiektSuggestLookup",
    "requireMailCenterAccess",
    "requireMailCenterForMutation",
    // Helper functions that internally call getSessionUser*() / requireOperations()
    "assertSalesAccess",
    "assertProcurementAccess",
    "assertNoteAccess",
    "userIdForMutation",
    "requireMailUser",
    "salesPersonIdForAction",
    "salesReporterForAction",
    "operationsUserOrNull",
    "zdEstimateUiSessionUser",
    // Bootstrap action uses setup token instead of session auth
    "validateSetupToken",
    // Ankieta przez link: token linku zamiast sesji (publiczna z założenia, decyzja właściciela 05.12.2026)
    "requirePublicSurveyLink",
    // Delegate functions: call auth internally but CodeQL AST analysis
    // doesn't follow call graph into other function bodies
    "acknowledgeOrders",
    "actionSearchZdReceiveFilter",
    "actionListActiveVacationsForSupplier",
    "actionFetchCarrierPhones"
  ]
}

/** Wywołanie funkcji autentykacyjnej w ciele funkcji. */
predicate isAuthCall(CallExpr call) {
  exists(VarRef v | v = call.getCallee() and isAuthFunction(v.getName()))
  or
  exists(PropAccess p | p = call.getCallee() and isAuthFunction(p.getPropertyName()))
}

/** Exported async function o nazwie zaczynającej się od "action".
 *  Sprawdzenie exportu pominięte — CodeQL JS API nie exposes getModifiers() na Function.
 *  False positive rate negligible: non-exported async functions starting with "action" are rare. */
predicate isServerAction(Function f) {
  f.getName().matches("action%") and
  f.isAsync() and
  not f.getName() in ["actionClearMustChangePassword"]
}

from Function f
where
  isServerAction(f) and
  not exists(CallExpr c |
    c.getEnclosingFunction+() = f and
    isAuthCall(c)
  )
select f, "Server action '" + f.getName() + "' nie wywołuje żadnej funkcji autentykacyjnej (getSessionUser, requireAdmin, requireSalesAccount, itp.)."
