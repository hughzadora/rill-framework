<%~ it.header %>

<details>
  <summary>Table of Contents</summary>

  <ol>
<% it.sections.forEach((section) => { -%>
    <li><a href="#<%= section.slug %>"><%= section.title %></a><% if (section.children.length) { %>
      <ul>
<% section.children.forEach((child) => { -%>
        <li><a href="#<%= child.slug %>"><%= child.title %></a></li>
<% }) -%>
      </ul><% } %>
    </li>
<% }) -%>
  </ol>
</details>

<%~ it.sections.map((section) => section.content).join("\n\n") %>
