# The diagram

`docs/diagram.svg` is the source of the picture shown in the app under **How it works** (and
`public/diagram.svg` is the copy the app serves — keep the two in step).

It is plain SVG: open it in any editor, change the text or the boxes, save, and copy it to
`public/`. The relationships it draws are the ones the database enforces:

- a customer has a credit limit; a sale draws it down
- a credit sale produces instalments; a sale also produces stock movements
- payments and returns both apply to instalments (one allocation table)
- what is left on the instalments is the receivable
- expenses sit beside collections in the cash position
- every report reads these same rows
