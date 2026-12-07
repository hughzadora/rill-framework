<%~ it.header %>

<% if (it.documents.length) { %>
| Document | Purpose |
| --- | --- |
<% it.documents.forEach((doc) => { -%>
| [<%= doc.title %>](<%= doc.path %>) | <%= doc.purpose %> |
<% }) -%>
<% } else { %>
No additional documents are declared. Maintain the consumer's docs index in its input document.
<% } %>
