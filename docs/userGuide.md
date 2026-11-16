# User Guide

This guide explains how to use the Kobo knowledge base admin app: signing in, adding documents, checking that they are ready, searching, and managing your settings.

---

## Prerequisites

**Please ensure the application is deployed before proceeding.**

See the [Deployment Guide](./deploymentGuide.md) for deployment instructions.

You also need an account. Self-sign-up is turned off, so an administrator creates your account and gives you your email address and a password.

---

## Introduction

The admin app manages the knowledge base that supports Kobo's AI form builder. The knowledge base is a collection of trusted documents, such as questionnaires, standards and guidance. When the form builder needs expert wording for a survey question, it looks up the most relevant passages from these documents.

With the app you can add documents and describe them with tags, see whether each document is ready, remove documents, and try searches to check what the form builder would find. The app does not write survey questions. Kobo's AI form builder does that, using the passages it retrieves.

### Key Features

- Sign in with your email address, and reset your password by email
- Upload a document and describe it with its sector, source, setting, type, year and topics
- See the status of every document: Pending, Processing, Ready or Failed
- Search the knowledge base by sector and setting to check what it returns
- Choose a light or dark theme and a text size, and edit your profile

---

## Getting Started

### Step 1: Access the Application and Sign In

Open the address of your deployment. Your administrator can give you the link. The home page takes you to the sign-in page.

1. Enter your **Email** and **Password**.
2. Sign in. You arrive at the **Documents** page.

The menu on the left has four items: **Documents**, **Upload knowledge**, **Search knowledge** and **Settings**. **Log out** is at the bottom of the menu.

**If you forget your password:**

1. On the sign-in page, choose **Forgot password?**.
2. Enter your email address. A verification code is sent to it.
3. On the next page, enter the 6-digit code, a **New password** and **Confirm new password**. The password needs at least 8 characters, and it should include an upper-case letter, a lower-case letter, a number and a symbol.
4. After the password is changed, you return to the sign-in page.

---

### Step 2: Add a Document

1. Choose **Upload knowledge** in the menu, or **Upload Knowledge** on the Documents page.
2. Under **Upload File**, drag your file into the box, or choose **Browse Files**. For the best results, use a Markdown (`.md`) file. See [Tips and Best Practices](#tips-and-best-practices).
3. Under **Knowledge Details**, fill in every field. All of them are required:

   | Field | What to enter |
   |-------|---------------|
   | **Document Name** | A short, readable name. It is filled in from the file name, and you can change it. |
   | **Sector** | The subject area: Wash, Nutrition, Shelter, Health, Education or Food Security |
   | **Source / Organization** | Who published the document, for example UNICEF, WHO, WFP, OCHA, IFRC, Sphere, JMP, MICS7, SMOSS or Other |
   | **Setting** | Where the questions apply: household, school, health-facility, emergency, provider or any |
   | **Document Type** | Questionnaire, Guidance, Standards, Reference or Inspection |
   | **Publication Year** | The year the document was published |
   | **Topics Covered** | One or more topics. Use **Add topics** to pick from the list. |

4. Choose **Sync Now**. The app uploads the file, saves its details and starts processing. Then it returns you to the Documents page.

The page shows when the knowledge base was last updated, or that it has not been synced yet. If something is missing, the page tells you: "Please select a file first" or "Document name is required". Choose **Cancel** to leave without uploading.

Documents uploaded here are always added as sector knowledge. You cannot add the always-on system guidance (the Questionnaire Methodology Reference) from the app. A developer loads it with the command-line ingestion script.

---

### Step 3: Check That the Document Is Ready

1. Open **Documents**.
2. Find your document. The **Status** column shows one of these:

   | Status | Meaning |
   |--------|---------|
   | **Pending** | Waiting to be processed |
   | **Processing** | Being split into passages and added to the knowledge base |
   | **Ready** | Added to the knowledge base, and available to searches |
   | **Failed** | Processing did not finish. Upload the file again. |

3. The page does not refresh by itself. Reload it to see the status change.

The list shows each document's name, type, tags, source and status, with the newest uploads first, and a count such as "Showing 5 of 5 files". Use the search box and the filters above the list to narrow it.

---

### Step 4: Try a Search

Use **Search knowledge** to check what the knowledge base returns for a question.

1. Enter your question or topic in **Query**.
2. Choose a **Setting** and a **Sector**. You cannot search until you have entered a query and chosen both.
3. Set **Max results**, the number of passages to return. The search page accepts 1 to 20.
4. Run the search. The matching passages are listed, best match first.

If nothing matches, the page says "No chunks matched. Try a different query or setting." Choose **Clear** to start again.

This is the same search that Kobo's form builder uses, so it is a good way to check that a new document can be found.

---

### Step 5: Delete a Document

1. On the Documents page, open the **More options** menu at the end of the document's row.
2. Choose **Delete**, and confirm the question that appears.

Deleting removes the document, its file, and its passages from the knowledge base. Delete one document at a time from the row menu. The **Download** and **Delete** buttons in the bar that appears when you tick files are not active.

---

### Step 6: Change Your Settings

Choose **Settings** in the menu.

- **Edit Profile:** update your **Full name**, **Email** and **Organization**, and save. The **Role** field shows Administrator.
- **Appearance:** choose a light or dark **Interface theme** and a small, medium or large **Text size**, then choose **Save changes**. Choose **Clear** to go back to your last saved choice. These two choices are stored in your browser, so each browser keeps its own.

To leave the app, choose **Log out** at the bottom of the menu.

---

## Common Use Cases

### Use Case 1: Add a new document to the knowledge base

You have a trusted questionnaire and want the form builder to be able to use it.

**Steps:**
1. Prepare the document as a Markdown file with clear headings.
2. Upload it and fill in the details (Step 2), choosing the sector and setting it applies to.
3. Reload the Documents page until the status is **Ready**.
4. Search for a question the document should answer (Step 4), and check that it appears.

### Use Case 2: Replace an updated document

A newer version of a document is available.

**Steps:**
1. Delete the old document from the Documents page (Step 5).
2. Upload the new version, using the same file name if you can (Step 2).
3. Reload the Documents page until the status is **Ready**, then run a search to check the new content.

### Use Case 3: Remove an outdated document

A document should no longer influence the form builder.

**Steps:**
1. Delete the document from the row menu (Step 5).
2. Search for something the document used to answer, and check that it no longer appears.

---

## Tips and Best Practices

- **Use Markdown or plain text files.** The upload page also accepts PDF, Word, Excel and PowerPoint files, but the system reads each file as plain text. Those formats come out unreadable, so convert them to Markdown first.
- **Choose tags carefully.** Searches filter by sector and setting, so a document with the wrong sector or setting is not found. A document with the setting **any** is found in every setting.
- **Give each document a unique file name.** The file name identifies the document, so a second upload with the same name replaces the first.
- **Use clear headings.** The system splits documents at headings, so each section becomes a passage that can be found on its own.
- **Reload to see progress.** Status does not update by itself.
- **Search after every upload.** A quick search shows whether the document can be found.
- **Upload only documents you are allowed to store.** They are kept in the knowledge base until you delete them.

---

## Frequently Asked Questions (FAQ)

### Q: Does the app write survey questions?
**A:** No. The app manages the knowledge. Kobo's AI form builder writes the questions, using passages it retrieves from this knowledge base.

### Q: Why is my document still Pending or Processing?
**A:** Documents are processed in the background. Reload the Documents page after a short wait. If the status is **Failed**, upload the file again.

### Q: Which file types can I upload?
**A:** The page accepts Markdown, PDF, Word, Excel and PowerPoint files. The system reads files as plain text, so use Markdown or plain text for readable results.

### Q: Can I update a document?
**A:** Yes. Upload the new version with the same file name, which replaces the old one. For a clean replacement, delete the old document first.

### Q: Where are my theme and text size saved?
**A:** In your browser. Each browser, and each device, keeps its own choice.

### Q: Can I create my own account?
**A:** No. An administrator creates accounts.

---

## Troubleshooting

### Issue: I cannot sign in
**Solution:** Check the email address and password. If you have forgotten the password, use **Forgot password?**. If the message says "Unexpected authentication response", ask your administrator to set a permanent password for your account.

### Issue: I did not receive a verification code
**Solution:** Check your spam folder, and check that you entered the same email address as your account. The system uses a basic email service with a limited daily quota. If the code still does not arrive, ask your administrator.

### Issue: The Documents page shows an error
**Solution:** Choose **Retry**. If it still fails, sign out and sign in again, because your session may have expired.

### Issue: The upload fails
**Solution:** Check your internet connection and choose **Sync Now** again. If the message is "File upload to S3 failed", the file did not reach storage, so nothing was saved.

### Issue: A search finds nothing
**Solution:** Try a different query. Check that the document's status is **Ready**, and that the setting and sector you chose match the tags on the document. Documents with the setting **any** are included in every search.

---

## Getting Help

If you encounter issues not covered in this guide:

- Contact your Kobo administrator
- For deployment or technical problems, see the Troubleshooting section of the [Deployment Guide](./deploymentGuide.md)

---

## Next Steps

- Explore the [API Documentation](./APIDoc.md) for programmatic access
- Check the [Architecture Deep Dive](./architectureDeepDive.md) to understand how the system works
- See the [Modification Guide](./modificationGuide.md) if you want to customize the application