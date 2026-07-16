# Pushing this to GitHub

From the repo folder:

```bash
cd capybara-tda
git init
git add .
git commit -m "Capybara TDA: topological wildfire intervention analysis"
git branch -M main

# create an empty repo on github.com first (no README/License), then:
git remote add origin https://github.com/<YOUR_USERNAME>/capybara-tda.git
git push -u origin main
```

If you use the GitHub CLI, the repo creation is one step:

```bash
cd capybara-tda
git init && git add . && git commit -m "Capybara TDA"
gh repo create capybara-tda --public --source=. --remote=origin --push
```
