import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
export function Loading() {
    return (_jsxs("div", { className: "state", role: "status", "aria-live": "polite", children: [_jsx("div", { className: "skeleton" }), _jsx("div", { className: "skeleton" }), _jsx("div", { className: "skeleton short" }), _jsx("p", { className: "muted", children: "Loading live AWS inventory..." })] }));
}
export function ErrorState({ error, onRetry }) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return (_jsxs("div", { className: "state error", role: "alert", children: [_jsx("h2", { children: "Could not load inventory" }), _jsx("p", { children: message }), _jsx("button", { className: "btn", onClick: onRetry, children: "Try again" })] }));
}
export function Empty({ children }) {
    return _jsx("div", { className: "state empty", children: _jsx("p", { children: children }) });
}
// Renders the right state for any query: loading, error, empty or ready.
export function QueryBoundary({ query, isEmpty, emptyMessage, children, }) {
    if (query.isPending)
        return _jsx(Loading, {});
    if (query.isError)
        return _jsx(ErrorState, { error: query.error, onRetry: () => query.refetch() });
    const data = query.data;
    if (isEmpty?.(data))
        return _jsx(Empty, { children: emptyMessage ?? "Nothing to show yet." });
    return _jsx(_Fragment, { children: children(data) });
}
